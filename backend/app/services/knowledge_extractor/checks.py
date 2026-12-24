"""Deterministic server-side checks for Knowledge Extractor candidates.

Nothing here calls a model: each rule is a fact the server can prove from the mapping, the type declarations and
the stored evidence. Failing a blocking rule keeps the candidate out of apply unless the reviewer overrides it with a
reason.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.services.knowledge_extractor.mapping import (
    action_param_schema,
    object_key_properties,
    object_type_properties,
)
from app.services.ontology_manager.builtin_action_service import submission_criteria
from app.services.ontology_manager.object_neo4j_store import (
    encode_object_id,
    fetch_object_from_neo4j,
)
from app.services.ontology_manager.object_query import QueryError, parse_filter

#: Rules that block acceptance unless explicitly overridden.
BLOCKING_RULES = frozenset(
    {
        "evidence",
        "types",
        "required",
        "link_endpoints",
        "link_target_exists",
        "alignment",
        "action_target",
        "action_applicable",
        "conflict",
        "orphan_link",
    }
)


@dataclass
class CheckContext:
    db: AsyncSession
    object_types: dict[str, ObjectType] = field(default_factory=dict)
    link_types: dict[str, LinkType] = field(default_factory=dict)
    actions: dict[str, OntologyActionType] = field(default_factory=dict)
    action_schemas: dict[str, dict[str, Any]] = field(default_factory=dict)
    #: Mapping snapshot of the run: tells whether an object type allows creating new instances.
    mapping: dict[str, Any] = field(default_factory=dict)
    #: Candidates of this run by id: used to resolve link endpoints and spot orphaned links.
    run_candidates: dict[str, dict[str, Any]] = field(default_factory=dict)


def _check(rule: str, ok: bool, message: str = "") -> dict[str, Any]:
    return {"rule": rule, "ok": ok, "message": message}


def _value_matches_type(value: Any, declared: str | None) -> bool:
    if value is None:
        return True
    kind = str(declared or "string").lower()
    if kind in ("number", "float", "double", "decimal"):
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if kind in ("integer", "int", "long"):
        return isinstance(value, int) and not isinstance(value, bool)
    if kind in ("boolean", "bool"):
        return isinstance(value, bool)
    if kind == "array":
        return isinstance(value, list)
    if kind in ("object", "json"):
        return isinstance(value, dict)
    if isinstance(value, (dict, list)):
        return False
    return True


def _missing(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def evaluate_filter_value(props: dict[str, Any], expression: str) -> bool | None:
    """Evaluate one Action `submission_criteria` expression against stored object values.

    Returns None when the expression cannot be parsed (caller treats it as "not checked").
    """
    try:
        flt = parse_filter(expression)
    except QueryError:
        return None
    if flt.via is not None:
        return None
    value = props.get(flt.prop)
    text = "" if value is None else str(value)
    op = flt.op
    if op == "is_null":
        return value is None or (isinstance(value, str) and not value.strip())
    if op == "is_not_null":
        return not (value is None or (isinstance(value, str) and not value.strip()))
    if op == "eq":
        return text == str(flt.value)
    if op == "ne":
        return text != str(flt.value)
    if op == "contains":
        return str(flt.value).lower() in text.lower()
    if op == "in":
        return text in [str(v) for v in (flt.value or [])]
    try:
        left = float(value)
        right = float(str(flt.value))
    except (TypeError, ValueError):
        left = right = 0.0
    if op == "gt":
        return left > right
    if op == "ge":
        return left >= right
    if op == "lt":
        return left < right
    if op == "le":
        return left <= right
    return None


async def object_exists(db: AsyncSession, ot: ObjectType, object_id: str) -> bool:
    props = await fetch_object_from_neo4j(db, ot, object_id)
    if props is not None:
        return True
    row = await db.get(ObjectInstance, object_id)
    return bool(row and row.object_type_id == ot.id)


def _object_identity(ot: ObjectType, properties: dict[str, Any]) -> str | None:
    keys = object_key_properties(ot)
    if keys and all(not _missing(properties.get(k)) for k in keys):
        return encode_object_id([properties.get(k) for k in keys])
    return None


def _conflict_check(data: dict[str, Any]) -> dict[str, Any]:
    conflicts = data.get("conflicts") or []
    return _check(
        "conflict",
        not conflicts,
        "; ".join(
            f"{c.get('property')}: {' vs '.join(str(v) for v in c.get('values') or [])}"
            for c in conflicts
        ),
    )


def _object_mapping(ctx: CheckContext, type_id: str) -> dict[str, Any]:
    mapping = ctx.mapping or {}
    for om in mapping.get("objects") or []:
        if isinstance(om, dict) and om.get("object_type_id") == type_id:
            return om
    return {}


def _type_errors(values: dict[str, Any], declared: dict[str, dict]) -> list[str]:
    return [
        f"{name}: {value!r} is not {declared[name].get('type')}"
        for name, value in values.items()
        if name in declared and not _value_matches_type(value, declared[name].get("type"))
    ]


async def _evidence_check(candidate: Any) -> dict[str, Any]:
    evidence = candidate.evidence or {}
    source = getattr(candidate, "source", None) or "model"
    quote = str(evidence.get("quote") or "").strip()
    if source == "manual" and not quote:
        return _check("evidence", True, "manual candidate without quote")
    if not quote:
        return _check("evidence", False, "no quote was recorded")
    if evidence.get("start") is None:
        return _check("evidence", False, "quote was not found verbatim in the source text")
    return _check("evidence", True)


async def _check_object(candidate: Any, ctx: CheckContext, data: dict[str, Any]) -> list[dict[str, Any]]:
    ot = ctx.object_types.get(candidate.type_id)
    if not ot:
        return [_check("types", False, f"object type {candidate.type_id} does not exist")]
    declared = object_type_properties(ot)
    properties = data.get("properties") or {}
    checks = [
        _check("types", not (errs := _type_errors(properties, declared)), "; ".join(errs))
    ]
    missing = [
        name
        for name, prop in declared.items()
        if prop.get("required") and _missing(properties.get(name))
    ]
    key_props = object_key_properties(ot)
    missing += [k for k in key_props if k not in missing and _missing(properties.get(k))]
    checks.append(
        _check("required", not missing, f"missing: {', '.join(missing)}" if missing else "")
    )
    object_mapping = _object_mapping(ctx, candidate.type_id)
    create = bool(object_mapping.get("create", True)) if object_mapping else True
    key_value = _object_identity(ot, properties)
    aligned = bool(candidate.resolved_object_id) or (
        key_value is not None and await object_exists(ctx.db, ot, key_value)
    )
    if key_value is not None:
        checks.append(_check("key", True, "matched an existing object" if aligned else ""))
    elif not create and not aligned:
        checks.append(_check("alignment", False, "needs a target existing object (no key to align by)"))
    else:
        checks.append(_check("key", True, "no key declared; reviewer chooses new or existing"))
    checks.append(_conflict_check(data))
    return checks


async def _check_link(candidate: Any, ctx: CheckContext) -> list[dict[str, Any]]:
    lt = ctx.link_types.get(candidate.type_id)
    if not lt:
        return [_check("types", False, f"link type {candidate.type_id} does not exist")]
    endpoint_errors: list[str] = []
    exists_errors: list[str] = []
    orphan = False
    for side, ref, expected_ot_id in (
        ("source", candidate.link_source_ref, lt.source_object_type_id),
        ("target", candidate.link_target_ref, lt.target_object_type_id),
    ):
        if not isinstance(ref, dict) or not ref.get("kind"):
            endpoint_errors.append(f"{side}: unresolved endpoint")
            continue
        if ref["kind"] == "candidate":
            other = ctx.run_candidates.get(str(ref.get("candidate_id") or ""))
            if not other:
                endpoint_errors.append(f"{side}: candidate not found")
                continue
            if other.get("kind") != "object":
                endpoint_errors.append(f"{side}: referenced candidate is not an object")
                continue
            if other.get("type_id") != expected_ot_id:
                endpoint_errors.append(f"{side}: candidate is not a {expected_ot_id}")
            if other.get("status") == "rejected":
                orphan = True
        elif ref["kind"] == "existing":
            object_id = str(ref.get("object_id") or "").strip()
            if not object_id:
                endpoint_errors.append(f"{side}: existing endpoint has no id")
                continue
            if ref.get("object_type_id") and ref["object_type_id"] != expected_ot_id:
                endpoint_errors.append(f"{side}: endpoint type mismatch")
            ot = ctx.object_types.get(expected_ot_id)
            if ot and not await object_exists(ctx.db, ot, object_id):
                exists_errors.append(f"{side}: object {object_id} is not in the ontology")
        else:
            endpoint_errors.append(f"{side}: unknown endpoint kind {ref.get('kind')}")
    return [
        _check("link_endpoints", not endpoint_errors, "; ".join(endpoint_errors)),
        _check("link_target_exists", not exists_errors, "; ".join(exists_errors)),
        _check("orphan_link", not orphan, "depends on a rejected candidate" if orphan else ""),
    ]


async def _load_target_props(
    db: AsyncSession, ot: ObjectType, object_id: str
) -> dict[str, Any] | None:
    props = await fetch_object_from_neo4j(db, ot, object_id)
    if props is not None:
        return dict(props)
    row = await db.get(ObjectInstance, object_id)
    if row and row.object_type_id == ot.id:
        return dict(row.data or {})
    return None


async def _check_action(candidate: Any, ctx: CheckContext, data: dict[str, Any]) -> list[dict[str, Any]]:
    action = ctx.actions.get(candidate.type_id)
    if not action:
        return [_check("types", False, f"action type {candidate.type_id} does not exist")]
    ot = ctx.object_types.get(action.object_type_id)
    if not ot:
        return [_check("types", False, "action type has no object type")]
    schema = ctx.action_schemas.get(candidate.type_id) or action_param_schema(action, ot, None)
    declared = {k: v for k, v in (schema.get("properties") or {}).items() if k != "object_id"}
    params = data.get("params") or {}
    checks = [_check("types", not (errs := _type_errors(params, declared)), "; ".join(errs))]
    required = [r for r in (schema.get("required") or []) if r != "object_id"]
    missing = [r for r in required if _missing(params.get(r))]
    checks.append(
        _check("required", not missing, f"missing: {', '.join(missing)}" if missing else "")
    )

    target = candidate.action_target or {}
    target_errors: list[str] = []
    target_props: dict[str, Any] = {}
    if action.rule_type != "object_create":
        if target.get("kind") == "existing":
            target_object_id = str(target.get("object_id") or "").strip()
            if not target_object_id:
                target_errors.append("target has no object id")
            else:
                props = await _load_target_props(ctx.db, ot, target_object_id)
                if props is None:
                    target_errors.append(f"target object {target_object_id} is not in the ontology")
                else:
                    target_props = props
        elif target.get("kind") == "candidate":
            other = ctx.run_candidates.get(str(target.get("candidate_id") or "").strip())
            if not other or other.get("kind") != "object":
                target_errors.append("target candidate is not an object candidate")
            elif other.get("type_id") != ot.id:
                target_errors.append("target candidate has the wrong object type")
        else:
            target_errors.append("target object is unresolved")
    checks.append(_check("action_target", not target_errors, "; ".join(target_errors)))

    applicable_messages: list[str] = []
    applicable_ok = True
    if target_props:
        for expr in submission_criteria(action.parameters):
            if evaluate_filter_value(target_props, expr) is False:
                applicable_ok = False
                applicable_messages.append(f"does not satisfy `{expr}`")
    checks.append(_check("action_applicable", applicable_ok, "; ".join(applicable_messages)))

    before = candidate.before_values or {}
    no_change = bool(
        before
        and params
        and all(k in before and str(before.get(k)) == str(v) for k, v in params.items())
    )
    checks.append(_check("no_change", not no_change, "new values equal current values" if no_change else ""))
    checks.append(_conflict_check(data))
    return checks


async def evaluate_candidate(candidate: Any, ctx: CheckContext) -> list[dict[str, Any]]:
    """Run every rule that applies to this candidate; return `[{rule, ok, message}]`."""
    data = candidate.data or {}
    checks: list[dict[str, Any]] = [await _evidence_check(candidate)]
    if candidate.kind == "object":
        checks.extend(await _check_object(candidate, ctx, data))
    elif candidate.kind == "link":
        checks.extend(await _check_link(candidate, ctx))
    elif candidate.kind == "action":
        checks.extend(await _check_action(candidate, ctx, data))
    else:
        checks.append(_check("types", False, f"unknown candidate kind {candidate.kind}"))
    return checks


def has_blocking_issue(checks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [c for c in checks if c.get("rule") in BLOCKING_RULES and not c.get("ok")]
