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
from dataclasses import dataclass, field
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
    CompiledCondition,
    ConditionError,
    LinkMeta,
    compile_condition,
    link_meta_for,
)
from app.services.platform.neo4j_async import run_with_neo4j_driver

#: How many triggering ids one hit keeps. The list exists so a reader can check a match; a hundred is
#: already more than anyone reads, and the property has to stay small on the node.
MAX_FROM_IDS = 100


class RuleError(ValueError):
    """The rule cannot be evaluated as written; the message says which part."""


@dataclass(frozen=True)
class RulePlan:
    """What an evaluation would write, computed from query rows alone."""

    #: ``(identity, row)`` pairs to SET.
    sets: list[dict[str, Any]] = field(default_factory=list)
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
    target_value: str,
    rule_id: str,
    version: int,
    now: datetime | None = None,
) -> RulePlan:
    """Decide what to write for each row: the pure core of an evaluation.

    A row is ``{"id": <api id>, "identity": {...}, "hit": bool, "current": <value|None>,
    "provenance": <json string|None>, "from_ids": [...]}``. ``current`` is the property as it stands,
    which is what makes "this instance lost its match" visible — without it a rule could only ever add.
    """
    stamp = (now or datetime.now(timezone.utc)).isoformat()
    plan = RulePlan()
    for row in rows:
        if not row.get("hit"):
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
                "value": target_value,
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
    return ", ".join(f"{_quoted(k)}: row.{_quoted(k)}" for k in identity)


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
    rows = (
        await db.execute(select(LinkType).where(LinkType.source_object_type_id.in_(scope_ids)))
    ).scalars()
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
    where: str,
    columns: Sequence[str],
    target_property: str | None,
    provenance: Sequence[str],
) -> str:
    selects = [
        _identity_map(columns) + " AS identity",
        f"n.`{columns[0]}` AS id",
        f"({where}) AS hit",
    ]
    if target_property:
        # A filter rule writes nothing, so there is no value and no evidence to read back.
        selects.append(f"n.{_quoted(target_property)} AS current")
        selects.append(f"n.{_quoted(provenance_key(target_property))} AS provenance")
    for i, expr in enumerate(provenance):
        selects.append(f"{expr} AS from_{i}")
    return f"MATCH (n:{_label_expression(labels)})\nRETURN " + ", ".join(selects)


def _rows_from_records(records: list[dict[str, Any]], provenance_count: int) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for rec in records:
        from_ids: list[str] = []
        for i in range(provenance_count):
            for item in rec.get(f"from_{i}") or []:
                if item is not None and item not in from_ids:
                    from_ids.append(str(item))
        out.append(
            {
                "id": str(rec.get("id")),
                "identity": dict(rec.get("identity") or {}),
                "hit": bool(rec.get("hit")),
                "current": rec.get("current"),
                "provenance": rec.get("provenance"),
                "from_ids": from_ids,
            }
        )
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
    if rule.product == "derive_property" and (not rule.target_property or rule.target_value is None):
        raise RuleError("a derive_property rule needs target_property and target_value")
    if rule.product == "filter" and rule.target_property:
        raise RuleError("a filter rule names a condition; it does not write a property")

    now = datetime.now(timezone.utc)
    if rule.effective_from is not None and rule.effective_from > now:
        return RulePlan(), True

    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        raise RuleError("the rule's scope type no longer exists")

    links = await _links_for_scope(db, scope) if condition is None else {}
    compiled = condition or compile_condition(rule.condition or {}, links)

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
        where=compiled.where,
        columns=columns,
        target_property=rule.target_property,
        provenance=compiled.provenance_for("n"),
    )
    records = await run_with_neo4j_driver(ds, lambda driver: _fetch(driver, query, compiled.params))
    rows = _rows_from_records(records, len(compiled.provenance))
    if rule.product == "filter":
        # No write, no declaration: the condition is the product. `sets` stays empty on purpose, so a caller
        # cannot mistake "matched" for "written".
        hits = [(row["id"], row["from_ids"][:MAX_FROM_IDS]) for row in rows if row["hit"]]
        return RulePlan(sets=[], clears=[], hits=hits), False
    plan = plan_writes(
        rows,
        target_property=rule.target_property,
        target_value=rule.target_value,
        rule_id=rule.id,
        version=rule.version,
        now=now,
    )
    if dry_run:
        return plan, False
    await run_with_neo4j_driver(
        ds,
        lambda driver: _apply(driver, labels=labels, plan=plan, target_property=rule.target_property),
    )
    return plan, False


def _fetch(driver, query: str, params: dict[str, Any]) -> list[dict[str, Any]]:
    with driver.session() as session:
        return [dict(record) for record in session.run(query, **params)]


def _apply(driver, *, labels: list[str], plan: RulePlan, target_property: str) -> None:
    """Write the plan in one transaction: a half-applied rule is not a state a reader should see."""
    quoted_label = _label_expression(labels)
    prop = _quoted(target_property)

    evidence = _quoted(provenance_key(target_property))

    def _run(tx) -> None:
        if plan.sets:
            tx.run(
                f"UNWIND $rows AS row MATCH (n:{quoted_label} {{{_match_map(plan.sets[0]['identity'])}}}) "
                f"SET n.{prop} = row.value, n.{evidence} = row.provenance",
                rows=plan.sets,
            ).consume()
        if plan.clears:
            tx.run(
                f"UNWIND $rows AS row MATCH (n:{quoted_label} {{{_match_map(plan.clears[0]['identity'])}}}) "
                f"REMOVE n.{prop}, n.{evidence}",
                rows=plan.clears,
            ).consume()

    with driver.session() as session:
        session.execute_write(_run)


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
        before = compile_condition(rule.condition or {}, links, prefix="b")
        after = compile_condition(new_condition, links, prefix="a")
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
    question a person asks before trusting a rule. It writes nothing and needs no property: a `filter` rule is
    applied here exactly the way a `derive_property` rule is evaluated.
    """
    scope = await db.get(ObjectType, rule.scope_type_id)
    if scope is None:
        raise RuleError("the rule's scope type no longer exists")
    links = await _links_for_scope(db, scope)
    try:
        compiled = compile_condition(rule.condition or {}, links)
    except ConditionError as exc:
        raise RuleError(str(exc)) from exc

    ds = await get_first_neo4j_datasource(db)
    if ds is None:
        raise RuleError("no Neo4j data source is configured, so instances cannot be read")

    from app.services.ontology_manager.inheritance import expanded_labels

    labels = await expanded_labels(db, scope.id)
    columns = resolve_write_id_columns(scope)
    display = (scope.display_property or columns[0]).strip() or columns[0]

    # A rule with no hop matches on the object's own properties, and then the evidence column would be empty —
    # so read the very properties the condition compared, and show their values instead.
    reads = list(compiled.reads)
    selects = [
        _identity_map(columns) + " AS identity",
        f"toString(n.`{columns[0]}`) AS id",
        f"toString(n.`{display}`) AS display",
        "labels(n)[0] AS label",
        f"({compiled.where}) AS hit",
    ]
    for i, name in enumerate(reads):
        selects.append(f"toString(n.{_quoted(name)}) AS read_{i}")
    for i, expr in enumerate(compiled.provenance):
        selects.append(f"{expr} AS from_{i}")
    query = (
        f"MATCH (n:{_label_expression(labels)})\n"
        f"WITH n WHERE {compiled.where}\n"
        f"RETURN {', '.join(selects)} LIMIT $limit"
    )

    def _run(driver) -> list[dict[str, Any]]:
        with driver.session() as session:
            return [
                dict(record)
                for record in session.run(query, limit=limit, **compiled.params)
            ]

    records = await run_with_neo4j_driver(ds, _run)
    # Each hop contributes one evidence list; the graph needs the relation name *and* the far end's label.
    hops = [(hop["rel_type"].strip("`"), hop["label"].strip("`")) for hop in compiled.hops]
    objects = []
    for record in records:
        from_ids: list[str] = []
        for i in range(len(compiled.provenance)):
            for item in record.get(f"from_{i}") or []:
                if item is not None and str(item) not in from_ids:
                    from_ids.append(str(item))
        objects.append(
            {
                "id": record.get("id"),
                "display": record.get("display") or record.get("id"),
                "label": (record.get("label") or "").strip("`") or labels[0].strip("`"),
                "fields": [
                    {"name": name, "value": record.get(f"read_{i}")}
                    for i, name in enumerate(reads)
                    if record.get(f"read_{i}") is not None
                ],
                # Which relation produced each piece of evidence: the graph draws an edge per hop.
                "from": [
                    {
                        "id": value,
                        "via": hops[i][0] if i < len(hops) else "",
                        "label": hops[i][1] if i < len(hops) else "",
                    }
                    for i, values in enumerate(
                        [record.get(f"from_{j}") or [] for j in range(len(compiled.provenance))]
                    )
                    for value in values
                    if value is not None
                ],
            }
        )
    return {
        "type": {"id": scope.id, "name": scope.name, "label": labels[0].strip("`")},
        "property": rule.target_property,
        "value": rule.target_value,
        "objects": objects,
    }
