"""Evaluate a rule against the instances of its type, and write what it decided.

Two halves, kept apart on purpose:

* ``plan_writes`` is pure — given the query rows, say what to set and what to clear. Every interesting
  decision (a value that stops matching disappears; a rule that only writes its own key of `derived`)
  is testable without a graph.
* ``evaluate_rule`` reads and writes through Neo4j. It carries no judgement of its own.

The rule is an observer with a pen for exactly one property. It never touches another rule's derived
property and never deletes an instance.

A derived value on a node is two properties, not one:

    tier              = "高价值"                              the value, so filters and charts can use it
    tier__derived     = '{"by":…,"from":[…],"at":…}'          the evidence, as a JSON *string*

Neo4j properties cannot hold a map (a first live run failed with exactly that), and flattening the
evidence into `tier__by` / `tier__from` / `tier__at` would triple the property count on every type.
One JSON string keeps the evidence next to the value, uses no plugin, and is parseable by the API.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Any, Iterable, Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.services.ontology_manager.object_neo4j_store import (
    get_first_neo4j_datasource,
    resolve_write_id_columns,
)
from app.services.ontology_rules.condition import (
    CompiledOutcome,
    CompiledCondition,
    ConditionError,
    LinkMeta,
    compile_outcomes,
    compile_condition,
    link_meta_for,
)
from app.services.platform.neo4j_async import run_with_neo4j_driver

#: How many triggering ids one hit keeps. The list exists so a reader can check a match; a hundred is
#: already more than anyone reads, and the property has to stay small on the node.
MAX_FROM_IDS = 100

#: How many evidence objects the matches endpoint returns per row. The graph draws a handful; the rest is payload.
MATCH_FROM_LIMIT = 24


class RuleError(ValueError):
    """The rule cannot be evaluated as written; the message says which part."""


@dataclass(frozen=True)
class RulePlan:
    """What an evaluation would write, computed from query rows alone."""

    #: ``(identity, row)`` pairs to SET.
    sets: list[dict[str, Any]] = field(default_factory=list)
    #: How many nodes the write actually touched. `None` until it ran — the plan is not the outcome.
    written: int | None = None
    #: How many had their value removed.
    cleared: int | None = None
    #: Identity maps whose derived key must be removed, with the resulting `derived` map.
    clears: list[dict[str, Any]] = field(default_factory=list)
    #: The instances that matched, for the reader.
    hits: list[tuple[str, list[str]]] = field(default_factory=list)

    @property
    def entering(self) -> list[str]:
        return [row["id"] for row in self.sets]

    @property
    def leaving(self) -> list[str]:
        return [row["id"] for row in self.clears]


def provenance_key(target_property: str) -> str:
    """Where the evidence for one derived value lives. Kept beside it, so deleting one deletes both."""
    return f"{target_property}__derived"


def plan_writes(
    rows: Iterable[dict[str, Any]],
    *,
    target_property: str,
    rule_id: str,
    version: int,
    now: datetime | None = None,
) -> RulePlan:
    """Decide what to write for each row: the pure core of an evaluation.

    A row is ``{"id": <api id>, "identity": {...}, "value": <str|None>, "current": <value|None>,
    "provenance": <json string|None>, "from_ids": [...]}``. ``value`` is the outcome that won, or `None` when no
    outcome holds — which is what makes "this instance lost its match" visible; without it a rule could only add.
    """
    stamp = (now or datetime.now(timezone.utc)).isoformat()
    plan = RulePlan()
    for row in rows:
        value = row.get("value")
        if value is None:
            # Clear only what this rule wrote. A value that came from anywhere else — a hand edit, an older
            # version of the same rule, an import — is not ours to remove.
            if row.get("current") is None:
                continue
            existing = _read_provenance(row.get("provenance"))
            if existing is None or not str(existing.get("by", "")).startswith(f"rule:{rule_id}@"):
                continue
            plan.clears.append({"identity": row["identity"], "id": row["id"]})
            continue
        from_ids = list(row.get("from_ids") or [])[:MAX_FROM_IDS]
        plan.sets.append(
            {
                "identity": row["identity"],
                "id": row["id"],
                "value": value,
                "provenance": json.dumps(
                    {"by": f"rule:{rule_id}@v{version}", "from": from_ids, "at": stamp},
                    ensure_ascii=False,
                ),
            }
        )
        plan.hits.append((row["id"], from_ids))
    return plan


def _read_provenance(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _quoted(name: str) -> str:
    if "`" in name or "\n" in name or "\r" in name:
        raise RuleError(f"{name!r} cannot be a property name")
    return f"`{name}`"


def _match_map(identity: dict[str, Any]) -> str:
    """The MATCH pattern for one write row.

    The identity lives under `row.identity`, not at the top of the row — reading it as `row.<key>` worked only when
    the type's key happened to be named `id` (a Transaction), and silently matched nothing for any other key
    (a Cycle, keyed by `cycle`). Nothing failed; the counter just stayed at zero.
    """
    return ", ".join(f"{_quoted(k)}: row.identity.{_quoted(k)}" for k in identity)


def _identity_map(columns: Sequence[str], node: str = "n") -> str:
    return "{" + ", ".join(f"`{c}`: {node}.`{c}`" for c in columns) + "}"


async def _links_for_scope(db: AsyncSession, scope: ObjectType) -> dict[str, LinkMeta]:
    """Every outbound link from the scope type *or its subtypes*, by name and by id.

    A rule on ``保险产品`` has to be able to follow a link somebody declared on ``重疾险`` — otherwise the
    rule works on the parent's instances and silently cannot see the children's relations. The scope's
    own declaration wins when both exist under one name: the rule was written against the parent.
    """
    from app.services.ontology_manager.inheritance import expanded_type_ids

    scope_ids = await expanded_type_ids(db, scope.id)
    rows = list(
        (
            await db.execute(select(LinkType).where(LinkType.source_object_type_id.in_(scope_ids)))
        ).scalars()
    )
    # A two-hop clause needs the second relation too, and its source is the *target* of the first. One more
    # level is enough because a chain is at most two hops; `setdefault` keeps the scope's own link winning.
    reached = {link.target_object_type_id for link in rows}
    if reached:
        rows.extend(
            (
                await db.execute(
                    select(LinkType).where(LinkType.source_object_type_id.in_(reached))
                )
            ).scalars()
        )
    targets: dict[str, ObjectType] = {}
    out: dict[str, LinkMeta] = {}
    for link in rows:
        target = (
            await db.execute(select(ObjectType).where(ObjectType.id == link.target_object_type_id))
        ).scalar_one_or_none()
        if target is None:
            continue
        targets[target.id] = target
        meta = link_meta_for(link, target)
        # The scope's own link type is inserted first and never overwritten by a subtype's namesake.
        out.setdefault(link.name, meta)
        out[link.id] = meta
    return out


def _label_expression(labels: list[str]) -> str:
    """A Neo4j 5 label expression: ``(n:`保险产品`|`重疾险`)`` — one match over the whole family."""
    if not labels:
        raise RuleError("the rule's scope type resolves to no labels")
    return "|".join(_quoted(label) for label in labels)


def _read_query(
    *,
    labels: list[str],
    columns: Sequence[str],
    outcomes: Sequence[Any],
    target_property: str | None,
    display_property: str | None = None,
) -> str:
    """One pass over the scope: which outcome wins for each object, with that outcome's own evidence.

    The outcome is computed in Cypher (``CASE``), so "first match wins" is one query rather than N passes, and the
    evidence columns are selected per outcome so a match never borrows another outcome's hops.
    """
    selects = [
        _identity_map(columns) + " AS identity",
        f"toString(n.`{columns[0]}`) AS id",
    ]
    if display_property:
        selects.append(f"toString(n.`{display_property}`) AS display")
        selects.append("labels(n)[0] AS label")
    case = " ".join(
        f"WHEN ({outcome.compiled.where}) THEN {index}" for index, outcome in enumerate(outcomes)
    )
    selects.append(f"CASE {case} ELSE -1 END AS outcome")
    if target_property:
        selects.append(f"n.{_quoted(target_property)} AS current")
        selects.append(f"n.{_quoted(provenance_key(target_property))} AS provenance")
    for index, outcome in enumerate(outcomes):
        for j, expr in enumerate(outcome.compiled.provenance):
            selects.append(f"{expr} AS p_{index}_{j}")
        for j, name in enumerate(outcome.compiled.reads):
            selects.append(f"toString(n.{_quoted(name)}) AS f_{index}_{j}")
    return f"MATCH (n:{_label_expression(labels)})\nRETURN " + ", ".join(selects)


def _outcome_params(outcomes: Sequence[Any]) -> dict[str, Any]:
    params: dict[str, Any] = {}
    for outcome in outcomes:
        params.update(outcome.compiled.params)
    return params


def _rows_from_records(records: list[dict[str, Any]], outcomes: Sequence[Any]) -> list[dict[str, Any]]:
    """Resolve each record's winning outcome into the value, evidence and compared fields of that outcome alone."""
    out: list[dict[str, Any]] = []
    for record in records:
        index = int(record.get("outcome") if record.get("outcome") is not None else -1)
        row: dict[str, Any] = {
            "id": str(record.get("id")),
            "identity": dict(record.get("identity") or {}),
            "value": outcomes[index].value if 0 <= index < len(outcomes) else None,
            "current": record.get("current"),
            "provenance": record.get("provenance"),
            "from_ids": [],
            # The same hops with the relation and the far label, for the graph view. `from_ids` stays a list of
            # ids because the stored evidence and the API's hit list both expect strings.
            "from_objects": [],
            "fields": [],
        }
        if "display" in record:
            row["display"] = record.get("display")
            row["label"] = (record.get("label") or "").strip("`")
        if 0 <= index < len(outcomes):
            outcome = outcomes[index]
            hop_labels = [
                (hop["rel_type"].strip("`"), hop["label"].strip("`")) for hop in outcome.compiled.hops
            ]
            for j in range(len(outcome.compiled.provenance)):
                via, far_label = hop_labels[j] if j < len(hop_labels) else ("", "")
                for item in record.get(f"p_{index}_{j}") or []:
                    if item is not None and str(item) not in row["from_ids"]:
                        row["from_ids"].append(str(item))
                        row["from_objects"].append(
                            {"id": str(item), "via": via, "label": far_label}
                        )
            for j, name in enumerate(outcome.compiled.reads):
                value = record.get(f"f_{index}_{j}")
                if value is not None:
                    row["fields"].append({"name": name, "value": value})
        out.append(row)
    return out


async def evaluate_rule(
    db: AsyncSession,
    rule: Any,
    *,
    dry_run: bool = False,
    condition: CompiledCondition | None = None,
) -> tuple[RulePlan, bool]:
    """Run a rule. Returns the plan and whether it was skipped (declared, not yet in effect)."""
    # `filter` names a condition without writing anything: evaluation counts and lists the matches, which is
    # what makes the condition reusable — an object set, an agent prompt and this page all ask the same rule.
    # `violation` / `flag` are not implemented, and say so rather than pretending to be a filter.
    if rule.product not in ("derive_property", "filter"):
        raise RuleError(
            f"only derive_property and filter rules are evaluated in this version; {rule.product!r} is not implemented"
        )
    if rule.product == "derive_property" and (not rule.target_property or not rule.outcomes):
        raise RuleError("a derive_property rule needs target_property and at least one outcome")
    if rule.product == "filter" and rule.target_property:
        raise RuleError("a filter rule names a condition; it does not write a property")

    now = datetime.now(timezone.utc)
    if rule.effective_from is not None and rule.effective_from > now:
        return RulePlan(), True

    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        raise RuleError("the rule's scope type no longer exists")

    links = await _links_for_scope(db, scope)
    if rule.product == "filter":
        outcomes = [CompiledOutcome(compiled=condition or compile_condition(rule.condition or {}, links), value="")]
    else:
        outcomes = compile_outcomes(rule.outcomes or [], links)

    ds = await get_first_neo4j_datasource(db)
    if ds is None:
        raise RuleError("no Neo4j data source is configured, so instances cannot be read")

    from app.services.ontology_manager.inheritance import expanded_labels

    labels = await expanded_labels(db, scope.id)
    # A child type is expected to share its parent's identity columns: a hierarchy whose members are
    # keyed differently would be two hierarchies. The write matches on the scope's columns.
    columns = resolve_write_id_columns(scope)
    query = _read_query(
        labels=labels,
        columns=columns,
        outcomes=outcomes,
        target_property=rule.target_property,
    )
    records = await run_with_neo4j_driver(ds, lambda driver: _fetch(driver, query, _outcome_params(outcomes)))
    rows = _rows_from_records(records, outcomes)
    if rule.product == "filter":
        # No write, no declaration: the condition is the product. `sets` stays empty on purpose, so a caller
        # cannot mistake "matched" for "written".
        hits = [
            (row["id"], row["from_ids"][:MAX_FROM_IDS]) for row in rows if row["value"] is not None
        ]
        return RulePlan(sets=[], clears=[], hits=hits), False
    plan = plan_writes(
        rows,
        target_property=rule.target_property,
        rule_id=rule.id,
        version=rule.version,
        now=now,
    )
    if dry_run:
        return plan, False
    written, cleared = await run_with_neo4j_driver(
        ds,
        lambda driver: _apply(driver, labels=labels, plan=plan, target_property=rule.target_property),
    )
    return replace(plan, written=written, cleared=cleared), False


def _fetch(driver, query: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    with driver.session() as session:
        return [dict(record) for record in session.run(query, **params)]


def _apply(driver, *, labels: list[str], plan: RulePlan, target_property: str) -> tuple[int, int]:
    """Write the plan in one transaction, and report how many nodes it actually touched.

    The counts come back from the write itself: reporting `len(plan.sets)` said "written 40" while the MATCH
    matched nothing, which is how the identity bug below stayed invisible.
    """
    quoted_label = _label_expression(labels)
    prop = _quoted(target_property)
    evidence = _quoted(provenance_key(target_property))

    def _run(tx) -> tuple[int, int]:
        written = cleared = 0
        if plan.sets:
            record = tx.run(
                f"UNWIND $rows AS row MATCH (n:{quoted_label} {{{_match_map(plan.sets[0]['identity'])}}}) "
                f"SET n.{prop} = row.value, n.{evidence} = row.provenance "
                "RETURN count(n) AS c",
                rows=plan.sets,
            ).single()
            written = int(record["c"] or 0) if record else 0
        if plan.clears:
            record = tx.run(
                f"UNWIND $rows AS row MATCH (n:{quoted_label} {{{_match_map(plan.clears[0]['identity'])}}}) "
                f"REMOVE n.{prop}, n.{evidence} "
                "RETURN count(n) AS c",
                rows=plan.clears,
            ).single()
            cleared = int(record["c"] or 0) if record else 0
        return written, cleared

    with driver.session() as session:
        return session.execute_write(_run)


def _outcomes_union(outcomes: Any, condition: Any, links: dict[str, LinkMeta], *, prefix: str):
    """One condition meaning "any outcome holds" — what a preview and a match count are about."""
    if not outcomes:
        return compile_condition(condition or {}, links, prefix=prefix)
    compiled = compile_outcomes(outcomes, links)
    merged = " OR ".join(f"({outcome.compiled.where})" for outcome in compiled)
    params: dict[str, Any] = {}
    for outcome in compiled:
        params.update(outcome.compiled.params)
    return CompiledCondition(
        where=merged,
        params=params,
        reads=tuple(dict.fromkeys(name for outcome in compiled for name in outcome.compiled.reads)),
        hops=(),
        provenance=(),
    )


async def preview_rule(db: AsyncSession, rule: Any, new_condition: Any) -> dict[str, list[str] | int]:
    """Which instances would enter or leave a rule's target property, without writing anything."""
    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        raise RuleError("the rule's scope type no longer exists")
    links = await _links_for_scope(db, scope)
    ds = await get_first_neo4j_datasource(db)
    if ds is None:
        raise RuleError("no Neo4j data source is configured, so instances cannot be read")
    from app.services.ontology_manager.inheritance import expanded_labels

    labels = await expanded_labels(db, scope.id)
    columns = resolve_write_id_columns(scope)
    try:
        # A preview compares the stored outcomes with the proposed ones: "how many match now" means "at least one
        # outcome holds", so a classification previews as a whole rather than one outcome at a time.
        before = _outcomes_union(rule.outcomes or [], rule.condition, links, prefix="b")
        after = _outcomes_union(None, new_condition, links, prefix="a")
    except ConditionError as exc:
        raise RuleError(str(exc)) from exc

    query = (
        f"MATCH (n:{_label_expression(labels)}) "
        f"RETURN toString(n.`{columns[0]}`) AS id, "
        f"({before.where}) AS before, ({after.where}) AS after"
    )
    params = {**before.params, **after.params}

    def _run(driver) -> list[dict[str, Any]]:
        with driver.session() as session:
            return [dict(record) for record in session.run(query, **params)]

    records = await run_with_neo4j_driver(ds, _run)
    entering = [r["id"] for r in records if r.get("after") and not r.get("before")]
    leaving = [r["id"] for r in records if r.get("before") and not r.get("after")]
    return {
        "entering": entering,
        "leaving": leaving,
        "matched_now": sum(1 for r in records if r.get("before")),
        "matched_after": sum(1 for r in records if r.get("after")),
    }


async def clear_rule_values(db: AsyncSession, rule: Any) -> int:
    """Remove every value this rule wrote, wherever it is still standing.

    Retiring or deleting a rule must not leave the values it derived behind: they would read as facts
    that nothing maintains any more, and the next `tier` query would answer from them.
    """
    if not rule.target_property:
        return 0
    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        return 0
    ds = await get_first_neo4j_datasource(db)
    if ds is None:
        return 0
    from app.services.ontology_manager.inheritance import expanded_labels

    prop = _quoted(rule.target_property)
    evidence = _quoted(provenance_key(rule.target_property))
    # `CONTAINS` on the marker, not `STARTS WITH`: the evidence is a JSON string, so the rule id is not at
    # its head — and matching the head would couple this to json.dumps' key order.
    query = (
        f"MATCH (n:{_label_expression(await expanded_labels(db, scope.id))}) "
        f"WHERE n.{evidence} CONTAINS $marker "
        f"WITH n, count(*) AS _ "
        f"REMOVE n.{prop}, n.{evidence} "
        "RETURN count(n) AS removed"
    )

    def _run(driver) -> int:
        def _tx(tx) -> int:
            record = tx.run(query, marker=f"rule:{rule.id}@").single()
            return int(record["removed"] or 0) if record else 0

        with driver.session() as session:
            return session.execute_write(_tx)

    return await run_with_neo4j_driver(ds, _run)


async def match_objects(db: AsyncSession, rule: Any, *, limit: int = 200) -> dict[str, Any]:
    """What this rule selects right now, shaped for a reader rather than for a writer.

    `evaluate` answers "what would change"; this answers "what does it pick, and on what evidence", which is the
    question a person asks before trusting a rule. It writes nothing.
    """
    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        raise RuleError("the rule's scope type no longer exists")
    links = await _links_for_scope(db, scope)
    try:
        if rule.product == "filter":
            outcomes = [CompiledOutcome(compiled=compile_condition(rule.condition or {}, links), value="")]
        else:
            outcomes = compile_outcomes(rule.outcomes or [], links)
    except ConditionError as exc:
        raise RuleError(str(exc)) from exc

    ds = await get_first_neo4j_datasource(db)
    if ds is None:
        raise RuleError("no Neo4j data source is configured, so instances cannot be read")

    from app.services.ontology_manager.inheritance import expanded_labels

    labels = await expanded_labels(db, scope.id)
    columns = resolve_write_id_columns(scope)
    display = (scope.display_property or columns[0]).strip() or columns[0]
    query = _read_query(
        labels=labels,
        columns=columns,
        outcomes=outcomes,
        target_property=rule.target_property,
        display_property=display,
    )
    limited = f"{query}\nLIMIT $limit"

    def _run(driver) -> list[dict[str, Any]]:
        with driver.session() as session:
            return [
                dict(record)
                for record in session.run(limited, limit=limit, **_outcome_params(outcomes))
            ]

    records = await run_with_neo4j_driver(ds, _run)
    objects = []
    for row in _rows_from_records(records, outcomes):
        if row["value"] is None:
            continue  # no outcome holds: the object is not selected at all
        objects.append(
            {
                "id": row["id"],
                "display": row.get("display") or row["id"],
                "label": row.get("label") or labels[0].strip("`"),
                "value": row["value"],
                "fields": row["fields"],
                # A two-hop clause can reach hundreds of objects per row; the list is evidence, not a dump.
                "from": row["from_objects"][:MATCH_FROM_LIMIT],
            }
        )
    return {
        "type": {"id": scope.id, "name": scope.name, "label": labels[0].strip("`")},
        "property": rule.target_property,
        "outcomes": [{"value": outcome.value} for outcome in outcomes],
        "objects": objects,
    }
