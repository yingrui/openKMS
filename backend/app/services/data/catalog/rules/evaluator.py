"""Evaluate one rule: resolve operands, compare, then publish or close an event.

Two evaluators, one pipeline. `{metric}` operands go through the data layer's metric engine
(`run_query`), `{dataset_agg}` operands through its dataset summary (`query_dataset_summary`); the
difference/ratio arithmetic and the comparison happen in memory. A rule never composes SQL — that
would make it a second query engine, with its own permission and timeout story.

Publishing rules (from the plan, §5):

* `None` from the condition means **unknown** (an operand could not be computed) — not a failure;
* a condition that stopped holding closes the open event (writes `event_end_time`, `resolved`);
* an event is only published when the rule carries a `suggestion` and `severity` is P0/P1.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.metric_definition import MetricDefinition
from app.models.metric_rule import MetricEvent, MetricRule
from app.models.semantic_model import SemanticModel
from app.models.semantic_model_field import SemanticModelField
from app.services.data.catalog.policy.catalog_access import can_read_model
from app.services.data.catalog.datasets.dataset_rows import query_dataset_summary
from app.services.identity.acl.caller import Caller
from app.services.data.catalog.rules.scoping import restricted_models_for_dataset, run_entity_scope
from app.services.data.catalog.sql.query import QueryError, run_query
from app.services.data.catalog.semantic.semantic_model_fields import is_temporal_datatype
from app.services.identity.acl.resource_acl_constants import PERM_READ, RT_DATASET
from app.services.identity.acl.resource_guard import load_scoped_resource
from app.services.data.catalog.rules.relations import (
    RelationError,
    residual,
    tolerance_of,
    validate_relation,
    weight_of,
    within_tolerance,
)
from app.services.data.catalog.rules.calendars import field_calendar
from app.services.data.catalog.rules.periods import PeriodError, parse_period
from app.services.data.catalog.rules.run_params import (
    period_argument,
    period_value,
    run_filters as run_filter_arguments,
    scope_filter,
)
from app.services.data.catalog.rules.conditions import (
    ConditionError,
    collect_datasets,
    collect_metrics,
    evaluate_groups,
    flatten_operands,
    operand_key,
    validate_condition,
)

#: One run fetches at most this many groups; beyond it the verdict is "cannot decide", never a partial set.
GROUP_LIMIT = 500

#: Severities that are worth a human's attention. P2 is "worth knowing" and stays in last_status.

PUBLISHING_SEVERITIES = ("P0", "P1")

INTENT_BY_SEVERITY = {"P0": "danger", "P1": "warning", "P2": "primary"}


@dataclass
class EvalResult:
    rule_id: str
    status: str  # pass | fail | unknown | skipped
    values: dict[str, float | None] = field(default_factory=dict)
    event_id: str | None = None
    reason: str | None = None
    group: dict | None = None
    #: Dry runs only: whether this hit carries advice and a publishable severity (so it *would* open one).
    would_publish: bool = False


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json_field(value: Any) -> Any:
    """A rule property that is conceptually JSON but stored in the object's string property."""
    if isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return None
    return value


def _as_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _rule_group_by(rule_data: dict) -> dict | None:
    """The dimension a rule is evaluated **per**: `{"field": "scenario_id", "label": "方案"}`.

    Palantir's rules are row pipelines: the dimension is a filter or a group-by *inside* the rule. Ours
    produce one verdict per subject, so a dimension the check is computed per is a group-by here too —
    and the run needs no parameter: one run covers every group and reports which ones fail.
    """
    group = _json_field(rule_data.get("group_by"))
    if not isinstance(group, dict) or not str(group.get("field") or "").strip():
        return None
    return group


@dataclass(frozen=True)
class RulePeriod:
    """The run's period, resolved once: the label, its interval, and the field it applies to."""

    field: str
    label: str
    start: str
    end: str
    kind: str
    datatype: str | None
    dimension: dict | None

    def filters(self, field: str | None = None) -> list[dict]:
        """The predicates for one operand's period column.

        A date column ranges over the interval; a key column (`cycle` text, `202611` integer) matches the
        label. The choice follows the column's datatype — the calendar already decided the interval.
        """
        target = (field or "").strip() or self.field
        if not target:
            return []
        if self.datatype and is_temporal_datatype(self.datatype):
            return [
                {"field": target, "op": ">=", "value": self.start},
                {"field": target, "op": "<=", "value": self.end},
            ]
        return [{"field": target, "op": "=", "value": self.label}]


async def _resolve_period(
    db: AsyncSession, rule: MetricRule, rule_data: dict, values: dict | None
) -> tuple[RulePeriod | None, str]:
    """`(period, reason)` — read the period argument, and turn its value into an interval.

    The interval is the only thing the period argument has beyond a filter: the field's calendar says what
    `2026-W46` covers. A calendar we cannot derive (`custom`) cannot label a run — the event would have no
    start or end — so it is refused here, once, with a reason.
    """
    argument = period_argument(rule_data)
    if argument is None:
        return None, ""
    label, reason = period_value(rule_data, values)
    if reason:
        return None, reason
    field_name = str(argument.get("field") or "").strip()
    if not field_name:
        return None, "the period argument needs the field it filters"
    metric = await db.get(MetricDefinition, rule.metric_id)
    if metric is None:
        return None, "metric not found"
    field = (
        await db.execute(
            select(SemanticModelField).where(
                SemanticModelField.semantic_model_id == metric.semantic_model_id,
                SemanticModelField.name == field_name,
            )
        )
    ).scalars().first()
    if field is None:
        return None, f"'{field_name}' is not a field of this model"
    kind = await field_calendar(db, field)
    if kind == "custom":
        return None, (
            f"'{field_name}' has a custom calendar: its value does not name an interval, so it cannot be a "
            "period"
        )
    try:
        start, end = parse_period(label, kind)
    except PeriodError as exc:
        return None, str(exc)
    return (
        RulePeriod(
            field=field_name,
            label=label,
            start=start,
            end=end,
            kind=kind,
            datatype=field.datatype,
            dimension=field.dimension,
        ),
        "",
    )


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


async def _metric_value(
    db: AsyncSession,
    caller: Caller,
    metric_id: str,
    filters: list | None = None,
    group_field: str | None = None,
    *,
    period_field: str | None = None,
    period: RulePeriod | None = None,
) -> tuple[float | None | dict[str, float | None], str]:
    metric = await db.get(MetricDefinition, metric_id)
    if metric is None:
        return None, f"metric {metric_id} not found"
    payload, sub = caller.payload, caller.sub
    verdict, deny_reason = await can_read_model(
        db, payload=payload, sub=sub, model_id=metric.semantic_model_id
    )
    if verdict != "ok":
        # A rule whose model the caller may not read is `unknown` with a reason — never an
        # exception: one such rule must not abort a batch of others.
        return None, deny_reason
    model = await db.get(SemanticModel, metric.semantic_model_id)
    if model is None:
        return None, f"metric {metric_id} has no semantic model"
    try:
        entity_scope, reason = await run_entity_scope(db, caller, model)
    except HTTPException as exc:
        # The scope resolver denies with 400/403 (no grant, several grants). Inside a batch that
        # is one rule's `unknown`, not the caller's whole request failing.
        detail = exc.detail
        message = detail.get("message") if isinstance(detail, dict) else str(detail)
        return None, message
    if reason:
        return None, reason
    period_scope = period.filters(period_field) if period else []
    filters = [*(filters or []), *period_scope] if period_scope else filters
    try:
        _sql, _columns, rows, capped, _ms = await run_query(
            db,
            model_id=metric.semantic_model_id,
            metric=metric_id,
            filters=filters or None,
            group_by=[{"field": group_field}] if group_field else None,
            limit=GROUP_LIMIT if group_field else 1,
            entity_scope=entity_scope,
        )
    except QueryError as exc:
        # A metric that cannot be computed is `unknown` with a reason, never a failed run.
        return None, str(exc)
    if capped:
        return None, f"more than {GROUP_LIMIT} groups — the run cannot decide on a partial set"
    if not rows:
        return None, f"metric {metric_id} returned no rows"
    if group_field:
        return {str(row.get(group_field)): _as_float(row.get("value")) for row in rows}, ""
    return _as_float(rows[0].get("value")), ""


async def _dataset_agg_value(
    db: AsyncSession,
    caller: Caller,
    spec: dict,
    group_field: str | None = None,
    *,
    period_field: str | None = None,
    period: "RulePeriod | None" = None,
    run_filters: list[dict] | None = None,
) -> tuple[float | None | dict[str, float | None], str]:
    dataset_id = str(spec.get("dataset_id"))
    # Same resource gate as the data grid: a rule may only read what the runner may read. Named here rather than
    # through the workspace's dataset alias: that package imports this one, and a cycle between two service packages
    # is a design fact, not a detail.
    try:
        await load_scoped_resource(db, caller, RT_DATASET, dataset_id, PERM_READ)
    except HTTPException as exc:
        # A rule over a dataset this caller may not read is `unknown` + reason. Raising here would
        # abort the whole batch, and the other rules have nothing to do with this grant.
        detail = exc.detail
        reason = detail.get("message") if isinstance(detail, dict) else str(detail)
        return None, f"cannot read dataset {dataset_id}: {reason}"
    restricted = await restricted_models_for_dataset(db, dataset_id)
    if restricted:
        # A dataset aggregate has no row policy (policies live on a model's data resources), so a rule over
        # a restricted model's dataset would read more rows than its author may see.
        return None, (
            "dataset aggregate over a restricted model does not apply row policies — use a metric instead"
        )
    # The period is compiled the same way as for a metric: the calendar decided the interval, the column's
    # datatype decides equality vs range.
    period_scope = period.filters(period_field) if period else []
    spec = {
        **spec,
        "filters": [*(spec.get("filters") or []), *period_scope, *(run_filters or [])],
    }
    fn = str(spec.get("fn"))
    column = spec.get("column")
    name = fn if not column else f"{fn}_{column}"
    try:
        summary = await query_dataset_summary(
            db,
            dataset_id,
            aggregates=[{"fn": fn, "column": column, "name": name}],
            filters=spec.get("filters") or [],
            group_by=[group_field] if group_field else None,
            limit=GROUP_LIMIT if group_field else 1,
        )
    except QueryError as exc:
        # The run asked for a slice this dataset cannot serve (an unknown column, say) — say so.
        return None, str(exc)
    if summary.capped:
        return None, f"more than {GROUP_LIMIT} groups — the run cannot decide on a partial set"
    if not summary.rows:
        return None, f"dataset {dataset_id} returned no rows"
    if group_field:
        return {str(row.get(group_field)): _as_float(row.get(name)) for row in summary.rows}, ""
    return _as_float(summary.rows[0].get(name)), ""


async def _resolve_operand(
    db: AsyncSession,
    caller: Caller,
    operand: dict,
    group_field: str | None = None,
    period: "RulePeriod | None" = None,
    run_filters: list[dict] | None = None,
) -> tuple[float | None | dict[str, float | None], str]:
    kind = next(key for key in operand if key not in ("filters", "period_field"))
    operand_period = operand.get("period_field")
    if kind == "metric":
        return await _metric_value(
            db,
            caller,
            str(operand["metric"]),
            [*(operand.get("filters") or []), *(run_filters or [])] or None,
            group_field,
            period_field=operand_period,
            period=period,
        )
    if kind == "dataset_agg":
        return await _dataset_agg_value(
            db,
            caller,
            dict(operand["dataset_agg"]),
            group_field,
            period_field=operand_period,
            period=period,
            run_filters=run_filters,
        )
    pair = (operand[kind][0], operand[kind][1])
    left, left_reason = await _resolve_operand(
        db, caller, pair[0], group_field, period, run_filters
    )
    if left is None:
        return None, left_reason
    right, right_reason = await _resolve_operand(
        db, caller, pair[1], group_field, period, run_filters
    )
    if right is None:
        return None, right_reason
    if group_field:
        merged: dict[str, float | None] = {}
        for key in {**left, **right}:  # type: ignore[arg-type]
            a = left.get(key)  # type: ignore[union-attr]
            b = right.get(key)  # type: ignore[union-attr]
            if kind == "diff":
                merged[key] = None if a is None or b is None else a - b
            else:
                merged[key] = None if a is None or not b else a / b
        return merged, ""
    if kind == "diff":
        return left - right, ""  # type: ignore[operator]
    if not right:
        return None, "ratio denominator is zero"
    return left / right, ""  # type: ignore[operator]


def _rule_payload(rule: MetricRule) -> dict:
    return rule.payload


def _group_key(value: Any) -> str:
    return "" if value is None else str(value)


async def _find_open_event(
    db: AsyncSession, *, rule: str, scope: str, period_start: str, period_end: str
) -> MetricEvent | None:
    rows = (
        await db.execute(
            select(MetricEvent).where(
                MetricEvent.rule_id == rule,
                MetricEvent.scope == scope,
                MetricEvent.period_start == period_start,
                MetricEvent.period_end == period_end,
                MetricEvent.event_end_time.is_(None),
            )
        )
    ).scalars().all()
    return rows[0] if rows else None


def _close(event: MetricEvent) -> None:
    event.event_end_time = _now()
    event.status = "resolved"
    event.intent = "success"


async def _close_open_events(
    db: AsyncSession,
    *,
    rule: str,
    scopes: list[str],
    period_start: str,
    period_end: str,
    within: list[str] | None = None,
) -> int:
    """Close the alerts of `rule` whose scope is not among `scopes` (or every one when empty).

    `within` is the run's narrowed scope: a run that only looked at two scenarios must not retire the alerts
    of the others — it never examined them.
    """
    rows = (
        await db.execute(
            select(MetricEvent).where(
                MetricEvent.rule_id == rule,
                MetricEvent.period_start == period_start,
                MetricEvent.period_end == period_end,
                MetricEvent.event_end_time.is_(None),
            )
        )
    ).scalars().all()
    closed = 0
    for event in rows:
        if within is not None and event.scope not in within:
            continue
        if scopes and event.scope in scopes:
            continue
        _close(event)
        closed += 1
    if closed:
        await db.flush()
    return closed


def _event_advice(rule_data: dict, advice: list[str]) -> str:
    """What to do about this event: the rule's own advice, plus the advice of each violated identity.

    One severity for the whole rule (it is one incident), but the fix differs per identity — "re-run the
    scenario" and "check the over-max threshold" are not the same instruction.
    """
    parts = [str(rule_data.get("suggestion") or "").strip(), *[a.strip() for a in advice]]
    seen: list[str] = []
    for part in parts:
        if part and part not in seen:
            seen.append(part)
    return "；".join(seen)


def _event_title(rule_data: dict, group: dict | None) -> str:
    """`方案 a97503a9… · <conclusion>` — the group first, because it is what the reader scans for."""
    conclusion = str(rule_data.get("conclusion") or rule_data.get("name") or "rule hit")
    label = str((group or {}).get("label") or "")
    raw_value = str((group or {}).get("value") or "")
    # A group value is often a UUID: eight characters identify it in a title, thirty-six drown it.
    value = raw_value if len(raw_value) <= 14 else f"{raw_value[:8]}…"
    return f"{label} {value} · {conclusion}".strip(" ·") if label else conclusion


async def _upsert_event(
    db: AsyncSession,
    *,
    rule: MetricRule,
    rule_data: dict,
    scope: str,
    group: dict | None,
    period: "RulePeriod | None",
    values: dict[str, float | None],
    advice: list[str] | None = None,
) -> str:
    period_start = period.start if period else ""
    period_end = period.end if period else ""
    period_label = period.label if period else None
    # Two runs of the same rule for the same scope and period must not both "find nothing" and insert:
    # a transaction-scoped lock on the dedupe key serialises them (the run owns its transaction).
    key = "|".join([rule.slug, scope, period_start, period_end])
    await db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": key})
    existing = await _find_open_event(
        db, rule=rule.id, scope=scope, period_start=period_start, period_end=period_end
    )
    evidence = {
        "rule_id": rule.slug,
        "rule_object_id": rule.id,
        "rule_version": rule.version,
        "group": group,
        "values": values,
        "at": _now(),
    }
    title = _event_title(rule_data, group)
    description = _event_advice(rule_data, advice or [])
    if existing is not None:
        # The rule's wording may have changed since the alert opened; refresh what the reader sees.
        existing.evidence = evidence
        existing.title = title
        existing.description = description
        existing.period_label = period_label
        await db.flush()
        return existing.id

    severity = rule.severity or "P1"
    event = MetricEvent(
        id=__import__("uuid").uuid4().hex,
        rule_id=rule.id,
        metric_id=rule.metric_id,
        event_id="|".join([rule.slug, scope, period_start]),
        dedupe_key=key,
        title=title,
        description=description,
        severity=severity,
        intent=INTENT_BY_SEVERITY.get(severity, "warning"),
        status="open",
        scope=scope,
        group_field=(group or {}).get("field"),
        period_start=period_start,
        period_end=period_end,
        period_label=period_label,
        evidence=evidence,
        event_start_time=_now(),
        rule_version=rule.version,
    )
    db.add(event)
    await db.flush()
    return event.id


async def evaluate_rule(
    db: AsyncSession,
    caller: Caller,
    *,
    rule: MetricRule,
    values: dict[str, Any] | None = None,
    dry_run: bool = False,
) -> list[EvalResult]:
    """Evaluate one rule — once per group when it declares `group_by`, otherwise once.

    A grouped rule asks "for each scenario, does this hold?" and answers per scenario, so one run shows
    *which* groups are broken instead of the caller having to pick one and run again.

    ``dry_run`` is the 试算: same numbers, same guardrails, but it publishes nothing, closes nothing and
    leaves the rule untouched. Writing a condition is iterative; the first three tries are wrong, and none
    of them should reach the inbox.

    ``values`` carries the run's arguments — including the period, which is just a filter that also names
    the interval this verdict belongs to. A required argument the caller omitted stops the run before any
    query: the rule's numbers are not wrong, they were never asked for.
    """
    rule_data = _rule_payload(rule)
    extra_filters, filter_reason = run_filter_arguments(rule_data, values)
    wanted_scopes, scope_reason = scope_filter(rule_data, values)
    period, period_reason = await _resolve_period(db, rule, rule_data, values)
    reason = filter_reason or scope_reason or period_reason
    if reason:
        return [EvalResult(rule_id=rule.id, status="unknown", values={}, group=None, reason=reason)]

    identities = _json_field(rule_data.get("identities"))
    if identities:
        return await _evaluate_identities(
            db,
            caller,
            rule=rule,
            rule_data=rule_data,
            identities=identities,
            period=period,
            dry_run=dry_run,
            run_filters=extra_filters,
            wanted_scopes=wanted_scopes,
        )

    condition = rule_data.get("condition")
    if isinstance(condition, str):
        try:
            condition = json.loads(condition)
        except json.JSONDecodeError as exc:
            raise ConditionError(f"condition is not valid JSON: {exc}") from exc
    validate_condition(condition)

    group = _rule_group_by(rule_data)
    group_field = str(group["field"]) if group else None
    operands = flatten_operands(condition)

    resolved_by_operand: dict[str, float | None | dict[str, float | None]] = {}
    reasons: list[str] = []
    for operand in operands:
        value, operand_reason = await _resolve_operand(
            db, caller, operand, group_field, period, extra_filters
        )
        resolved_by_operand[operand_key(operand)] = value
        if value is None and operand_reason:
            reasons.append(operand_reason)

    grouped = evaluate_groups(condition, resolved_by_operand, group_field)
    return await _finish(
        db,
        caller,
        rule=rule,
        rule_data=rule_data,
        grouped=grouped,
        reasons=reasons,
        group=group,
        group_field=group_field,
        period=period,
        dry_run=dry_run,
        wanted_scopes=wanted_scopes,
    )


async def _finish(
    db: AsyncSession,
    caller: Caller,
    *,
    rule: MetricRule,
    rule_data: dict,
    grouped: list[tuple[Any, bool | None, dict[str, Any]]],
    reasons: list[str],
    group: dict | None,
    group_field: str | None,
    period: "RulePeriod | None",
    dry_run: bool,
    wanted_scopes: list[str] | None = None,
    advice: dict[str, list[str]] | None = None,
) -> list[EvalResult]:
    """Turn per-group verdicts into results, events and `last_*` — the part every check shares.

    `grouped` is `(group value, hit, values)`: the condition history and a metric relation both end here,
    which is what keeps the publish gate, the dedupe and the closing rule in one place.
    """
    # A `key` argument narrows the run to the scopes the caller named. Everything outside them was never
    # examined, so it must not be reported and must not close an alert.
    absent: list[str] = []
    if wanted_scopes is not None and group_field:
        wanted = set(wanted_scopes)
        present = {_group_key(value) for value, _hit, _resolved in grouped}
        absent = [scope for scope in wanted_scopes if scope not in present]
        grouped = [entry for entry in grouped if _group_key(entry[0]) in wanted]

    results: list[EvalResult] = []
    failing_scopes: list[str] = []
    statuses: list[str] = []
    if not grouped and not absent:
        # Nothing was computed — an empty slice is "cannot decide", never a pass.
        statuses.append("unknown")
        results.append(
            EvalResult(
                rule_id=rule.id,
                status="unknown",
                values={},
                group=None,
                reason="; ".join(reasons) or "no rows for this run's slice",
            )
        )
    for group_value, hit, resolved in grouped:
        statuses.append("unknown" if hit is None else ("fail" if hit else "pass"))
        results.append(
            EvalResult(
                rule_id=rule.id,
                status=statuses[-1],
                values=resolved,
                group=({"field": group_field, "value": group_value} if group_field else None),
                reason="; ".join(reasons) if reasons else None,
            )
        )
        if hit is True and dry_run:
            # A trial reports the verdict it *would* have published, and stops there.
            results[-1].would_publish = bool(
                rule_data.get("suggestion")
                and str(rule_data.get("severity") or "P1") in PUBLISHING_SEVERITIES
            )
        elif hit is True:
            severity = str(rule_data.get("severity") or "P1")
            scope_value = _group_key(group_value)
            if rule_data.get("suggestion") and severity in PUBLISHING_SEVERITIES:
                failing_scopes.append(scope_value)
                results[-1].event_id = await _upsert_event(
                    db,
                    rule=rule,
                    rule_data=rule_data,
                    scope=scope_value,
                    group=({"field": group_field, "label": (group or {}).get("label"), "value": group_value}
                           if group_field else None),
                    period=period,
                    values=resolved,
                    advice=(advice or {}).get(scope_value, []),
                )
            else:
                results[-1].status = "pass"  # a hit without advice is not an event

    for scope in absent:
        # The caller asked for this scope and the period has no rows for it: undecidable, and said so.
        statuses.append("unknown")
        results.append(
            EvalResult(
                rule_id=rule.id,
                status="unknown",
                values={},
                group={"field": group_field, "value": scope},
                reason=f"scope '{scope}' has no rows in this period",
            )
        )

    # A run that decided at least one group says which events no longer hold — grouped or not. A run
    # where every operand was uncomputable decides nothing and must not close anything.
    if not dry_run and any(status in ("pass", "fail") for status in statuses):
        await _close_open_events(
            db,
            rule=rule.id,
            scopes=failing_scopes,
            period_start=period.start if period else "",
            period_end=period.end if period else "",
            within=wanted_scopes,
        )

    overall = "fail" if "fail" in statuses else ("unknown" if "unknown" in statuses else "pass")
    if dry_run:
        return results

    data: dict[str, Any] = {
        "last_run_at": _now(),
        "last_status": overall,
        "last_period_start": period.start if period else "",
        "last_period_end": period.end if period else "",
        # Why a run could not decide (`unknown`), or a one-line note for a failure. Empty on pass:
        # the numbers themselves stay in the alert's evidence, not on the rule.
        "last_reason": "; ".join(reasons) if reasons else None,
    }
    rule.apply_payload(data)
    await db.flush()
    return results


async def _identity_verdicts(
    db: AsyncSession,
    caller: Caller,
    *,
    relation: dict,
    group_field: str | None,
    period: "RulePeriod | None",
    run_filters: list[dict] | None,
) -> tuple[dict[str, tuple[bool | None, dict[str, Any]]], list[Any], list[str]]:
    """`(per-scope violated, scope order, reasons)` for one identity.

    The flag is `True` when the identity is **violated** (the same sense `_finish` expects), `False` when it
    holds, `None` when an operand could not be computed.
    """
    try:
        validate_relation(relation)
    except RelationError as exc:
        raise ConditionError(str(exc)) from exc

    tolerance = tolerance_of(relation)
    target_id = str((relation.get("target") or {}).get("metric") or "")
    target = dict(relation["target"])
    target_group = target.pop("group_field", None) or group_field
    target_value, reason = await _resolve_operand(
        db, caller, target, target_group, period, run_filters
    )
    reasons = [reason] if (target_value is None and reason) else []

    resolved_members: list[tuple[dict, Any]] = []
    for raw in relation["members"]:
        member = dict(raw)
        member_group = member.pop("group_field", None) or group_field
        value, member_reason = await _resolve_operand(
            db, caller, member, member_group, period, run_filters
        )
        if value is None and member_reason:
            reasons.append(member_reason)
        resolved_members.append((raw, value))

    keys: list[Any] = [None]
    if group_field:
        seen: set[str] = set()
        for value in [target_value, *(value for _member, value in resolved_members)]:
            if isinstance(value, dict):
                seen.update(key for key in value if key is not None)
        keys = sorted(seen)

    out: dict[str, tuple[bool | None, dict[str, Any]]] = {}
    order: list[Any] = []
    for key in keys:
        target_at = target_value.get(key) if isinstance(target_value, dict) else target_value
        member_at: list[tuple[float, float]] = []
        missing = target_at is None
        for raw, value in resolved_members:
            member_value = value.get(key) if isinstance(value, dict) else value
            if member_value is None:
                missing = True
                break
            member_at.append((weight_of(raw), float(member_value)))
        # The target's own number is keyed by its id: with several identities in one rule, a bare
        # `target` / `residual` key would be overwritten by the next identity.
        values: dict[str, Any] = {
            f"target:{target_id}": None if target_at is None else float(target_at)
        }
        for raw, value in resolved_members:
            values[str(raw["metric"])] = value.get(key) if isinstance(value, dict) else value
        scope = _group_key(key)
        order.append(key)
        if missing or target_at is None:
            values[f"residual:{target_id}"] = None
            out[scope] = (None, values)
            continue
        residual_value = residual(float(target_at), member_at)
        limit = max(tolerance.get("abs", 0.0), abs(float(target_at)) * tolerance.get("rel", 0.0))
        values[f"residual:{target_id}"] = residual_value
        values[f"tolerance:{target_id}"] = limit
        out[scope] = (
            not within_tolerance(residual_value, float(target_at), tolerance),
            values,
        )
    return out, order, reasons


async def _evaluate_identities(
    db: AsyncSession,
    caller: Caller,
    *,
    rule: MetricRule,
    rule_data: dict,
    identities: list[dict],
    period: "RulePeriod | None",
    dry_run: bool,
    run_filters: list[dict] | None = None,
    wanted_scopes: list[str] | None = None,
) -> list[EvalResult]:
    """Check every identity of the rule, per scope, and report one verdict per scope.

    A rule may assert several equalities at once (a snapshot's amount, line count, and two counts). They
    share the subject, the grouping and the run, so they are judged together: a scope fails if any
    identity is violated, is undecidable if nothing failed but some identity could not be computed, and
    holds only when all of them hold.
    """
    group = _rule_group_by(rule_data)
    group_field = str(group["field"]) if group else None

    merged: dict[str, list[Any]] = {}
    order: list[Any] = []
    merged_values: dict[str, dict[str, Any]] = {}
    reasons: list[str] = []
    advice: dict[str, list[str]] = {}
    for relation in identities:
        verdicts, scope_order, identity_reasons = await _identity_verdicts(
            db,
            caller,
            relation=relation,
            group_field=group_field,
            period=period,
            run_filters=run_filters,
        )
        reasons.extend(reason for reason in identity_reasons if reason not in reasons)
        for key in scope_order:
            scope = _group_key(key)
            if scope not in merged:
                merged[scope] = []
                merged_values[scope] = {}
                order.append(key)
            violated, values = verdicts[scope]
            merged[scope].append(violated)
            own_advice = str(relation.get("suggestion") or "").strip()
            if violated is True and own_advice:
                advice.setdefault(scope, []).append(own_advice)
            # Operand values are keyed by the operand itself, so two identities that share an operand
            # write the same number twice — no loss.
            merged_values[scope].update(values)

    grouped: list[tuple[Any, bool | None, dict[str, Any]]] = []
    for key in order:
        violated = merged[_group_key(key)]
        if any(flag is True for flag in violated):
            verdict: bool | None = True
        elif any(flag is None for flag in violated) or len(violated) != len(identities):
            # One identity had nothing to compare in this scope: "holds" would overstate the evidence.
            verdict = None
        else:
            verdict = False
        grouped.append((key, verdict, merged_values[_group_key(key)]))

    return await _finish(
        db,
        caller,
        rule=rule,
        rule_data=rule_data,
        grouped=grouped,
        reasons=reasons,
        group=group,
        group_field=group_field,
        period=period,
        dry_run=dry_run,
        wanted_scopes=wanted_scopes,
        advice=advice,
    )


async def evaluate_rules_for_subject(
    db: AsyncSession,
    caller: Caller,
    *,
    subject_type: str | None = None,
    subject_id: str | None = None,
    period_start: str = "",
    period_end: str = "",
    limit: int = 100,
    values: dict[str, Any] | None = None,
) -> list[EvalResult]:
    """Every active rule, optionally narrowed to one metric."""
    query = select(MetricRule).where(MetricRule.status == "active").order_by(MetricRule.created_at.desc())
    if subject_id:
        query = query.where(MetricRule.metric_id == subject_id)
    elif subject_type and subject_type != "metric":
        # Alerts are about metrics only; a dataset filter matches nothing.
        return []
    rules = (await db.execute(query.limit(limit))).scalars().all()
    results: list[EvalResult] = []
    for rule in rules:
        try:
            results.extend(
                await evaluate_rule(
                    db,
                    caller,
                    rule=rule,
                    values=values,
                )
            )
        except ConditionError as exc:
            results.append(EvalResult(rule_id=rule.id, status="skipped", reason=str(exc)))
        except HTTPException as exc:
            # A gate deeper in the pipeline (an unreadable data resource, a scope it cannot pick)
            # denies this one rule. Reporting the whole batch as forbidden would hide the rules the
            # caller *can* read, and the run is a report — not a mutation that must fail whole.
            detail = exc.detail
            reason = detail.get("message") if isinstance(detail, dict) else str(detail)
            results.append(EvalResult(rule_id=rule.id, status="unknown", reason=reason))
    return results


__all__ = [
    "EvalResult",
    "collect_datasets",
    "collect_metrics",
    "evaluate_rule",
    "evaluate_rules_for_subject",
]
