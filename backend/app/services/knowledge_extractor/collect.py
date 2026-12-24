"""Aggregating model output into candidates: merge objects/links/actions across chunks, resolve lookups."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.services.knowledge_extractor.context import LoadedTypeContext, read_object_props
from app.services.knowledge_extractor.grounding import find_existing_matches
from app.services.knowledge_extractor.mapping import (
    action_kind_key,
    actions_for_type,
    link_kind_key,
    links_for_type,
    object_key_properties,
)
from app.services.knowledge_extractor.merge import (
    earlier_evidence,
    merge_properties,
    normalized_hash,
)
from app.services.knowledge_extractor.text import locate_quote
from app.services.ontology_manager.object_neo4j_store import encode_object_id

MAX_QUOTE_CHARS = 200


def _metadata_values(metadata: dict[str, Any], field_name: str) -> list[Any]:
    value = metadata.get(field_name)
    if value is None:
        return []
    if isinstance(value, list):
        return [v for v in value if v not in (None, "")]
    return [value]


def evidence_for(markdown: str, raw: dict[str, Any]) -> dict[str, Any]:
    quote = str(raw.get("quote") or "").strip()[:MAX_QUOTE_CHARS]
    located = locate_quote(markdown, quote) if quote else None
    return {
        "quote": quote,
        "start": located[0] if located else None,
        "end": located[1] if located else None,
    }


# --------------------------------------------------------------------------- merge state


@dataclass
class ObjectAgg:
    identity: str
    type_id: str
    properties: dict[str, Any]
    conflicts: list[dict[str, Any]]
    evidence: dict[str, Any] | None
    key_value: str | None


@dataclass
class LinkAgg:
    key: str
    type_id: str
    source_ref: dict[str, Any]
    target_ref: dict[str, Any]
    evidence: dict[str, Any] | None


@dataclass
class ActionAgg:
    key: str
    type_id: str
    params: dict[str, Any]
    conflicts: list[dict[str, Any]]
    target: dict[str, Any] | None
    possible_matches: list[dict[str, Any]]
    before_values: dict[str, Any] | None
    evidence: dict[str, Any] | None


@dataclass
class Collector:
    object_aggs: dict[str, ObjectAgg] = field(default_factory=dict)
    object_order: list[str] = field(default_factory=list)
    link_aggs: dict[str, LinkAgg] = field(default_factory=dict)
    link_order: list[str] = field(default_factory=list)
    action_aggs: dict[str, ActionAgg] = field(default_factory=dict)
    action_order: list[str] = field(default_factory=list)


async def merge_objects_chunk(
    collector: Collector,
    *,
    output: dict[str, Any],
    object_mapping: dict[str, Any] | None,
    ot: ObjectType,
    markdown: str,
    chunk_refs: dict[str, str],
) -> None:
    mapped_props = set((object_mapping or {}).get("properties", {}).keys())
    key_props = object_key_properties(ot)
    for raw in output.get("objects") or []:
        if not isinstance(raw, dict):
            continue
        incoming = {
            k: v
            for k, v in (raw.get("properties") or {}).items()
            if k in mapped_props and v not in (None, "")
        }
        if not incoming:
            continue
        evidence = evidence_for(markdown, raw)
        key_value = None
        if key_props and all(incoming.get(k) not in (None, "") for k in key_props):
            key_value = encode_object_id([incoming[k] for k in key_props])
        identity = (
            f"key:{ot.id}:{key_value}"
            if key_value
            else f"hash:{ot.id}:{normalized_hash(incoming)}"
        )
        ref = str(raw.get("ref") or "").strip()
        if ref:
            chunk_refs[ref] = identity
        existing = collector.object_aggs.get(identity)
        if existing is None:
            collector.object_aggs[identity] = ObjectAgg(
                identity=identity,
                type_id=ot.id,
                properties=dict(incoming),
                conflicts=[],
                evidence=evidence,
                key_value=key_value,
            )
            collector.object_order.append(identity)
        else:
            existing.conflicts.extend(merge_properties(existing.properties, incoming))
            existing.evidence = earlier_evidence(existing.evidence, evidence)


async def endpoint_options(
    db: AsyncSession,
    *,
    side: str,
    raw: dict[str, Any],
    spec: dict[str, Any],
    endpoint_ot: ObjectType | None,
    endpoint_ot_id: str,
    chunk_refs: dict[str, str],
    metadata: dict[str, Any],
) -> list[dict[str, Any]]:
    if not endpoint_ot:
        return [{"kind": "unresolved"}]
    ref = str(raw.get(f"{side}_ref") or "").strip()
    identity = chunk_refs.get(ref) if ref else None
    if identity:
        return [{"kind": "candidate_identity", "identity": identity}]
    if spec.get("from") == "metadata":
        values = _metadata_values(metadata, str(spec.get("field") or ""))
        refs = [
            {"kind": "existing", "object_id": str(v), "object_type_id": endpoint_ot_id}
            for v in values
        ]
        return refs or [{"kind": "unresolved"}]
    lookup = raw.get(f"{side}_lookup")
    if not isinstance(lookup, dict) or not lookup:
        return [{"kind": "unresolved"}]
    matches = await find_existing_matches(db, endpoint_ot, lookup)
    if len(matches) == 1:
        return [
            {
                "kind": "existing",
                "object_id": matches[0]["id"],
                "object_type_id": endpoint_ot_id,
            }
        ]
    return [
        {
            "kind": "unresolved",
            "lookup": lookup,
            "possible_matches": [{"id": m["id"], "label": m["label"]} for m in matches],
        }
    ]


async def merge_links_chunk(
    db: AsyncSession,
    collector: Collector,
    *,
    output: dict[str, Any],
    mapping: dict[str, Any],
    type_ctx: LoadedTypeContext,
    type_id: str,
    markdown: str,
    chunk_refs: dict[str, str],
    metadata: dict[str, Any],
) -> None:
    own_links = {
        link_kind_key(type_ctx.link_types[str(lm["link_type_id"])]): lm
        for lm in links_for_type(mapping, type_id, type_ctx.link_types)
        if str(lm.get("link_type_id")) in type_ctx.link_types
    }
    for raw in output.get("links") or []:
        if not isinstance(raw, dict):
            continue
        lm = own_links.get(str(raw.get("link_type") or "").strip())
        if not lm:
            continue
        lt = type_ctx.link_types[str(lm["link_type_id"])]
        evidence = evidence_for(markdown, raw)
        endpoints: dict[str, list[dict[str, Any]]] = {}
        for side in ("source", "target"):
            endpoint_ot_id = (
                lt.source_object_type_id if side == "source" else lt.target_object_type_id
            )
            endpoints[side] = await endpoint_options(
                db,
                side=side,
                raw=raw,
                spec=lm.get(side) or {},
                endpoint_ot=type_ctx.object_types.get(endpoint_ot_id),
                endpoint_ot_id=endpoint_ot_id,
                chunk_refs=chunk_refs,
                metadata=metadata,
            )
        for src in endpoints["source"]:
            for tgt in endpoints["target"]:
                key = f"{lt.id}|{json.dumps(src, sort_keys=True)}|{json.dumps(tgt, sort_keys=True)}"
                if key not in collector.link_aggs:
                    collector.link_aggs[key] = LinkAgg(
                        key=key,
                        type_id=lt.id,
                        source_ref=src,
                        target_ref=tgt,
                        evidence=evidence,
                    )
                    collector.link_order.append(key)
                else:
                    collector.link_aggs[key].evidence = earlier_evidence(
                        collector.link_aggs[key].evidence, evidence
                    )


async def resolve_action_target(
    db: AsyncSession,
    *,
    action: OntologyActionType,
    action_ot: ObjectType,
    mapping: dict[str, Any],
    raw: dict[str, Any],
    chunk_refs: dict[str, str],
    metadata: dict[str, Any],
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], dict[str, Any] | None]:
    """Returns (target, possible_matches, before_values)."""
    if action.rule_type == "object_create":
        return None, [], None
    am = next(
        (
            row
            for row in mapping.get("actions") or []
            if isinstance(row, dict) and row.get("action_type_id") == action.id
        ),
        {},
    )
    spec = am.get("target") or {}
    target_ref = str(raw.get("target_ref") or "").strip()
    identity = chunk_refs.get(target_ref) if target_ref else None
    possible_matches: list[dict[str, Any]] = []
    if identity and spec.get("from") != "metadata":
        target: dict[str, Any] = {"kind": "candidate_identity", "identity": identity}
    elif spec.get("from") == "metadata":
        values = _metadata_values(metadata, str(spec.get("field") or ""))
        if len(values) == 1:
            target = {
                "kind": "existing",
                "object_id": str(values[0]),
                "object_type_id": action.object_type_id,
            }
        else:
            possible_matches = [{"id": str(v), "label": str(v)} for v in values[:5]]
            target = {"kind": "unresolved", "possible_matches": possible_matches}
    else:
        lookup = raw.get("target_lookup")
        if not isinstance(lookup, dict) or not lookup:
            target = {"kind": "unresolved"}
        else:
            matches = await find_existing_matches(db, action_ot, lookup)
            if len(matches) == 1:
                target = {
                    "kind": "existing",
                    "object_id": matches[0]["id"],
                    "object_type_id": action.object_type_id,
                }
            else:
                possible_matches = [{"id": m["id"], "label": m["label"]} for m in matches]
                target = {"kind": "unresolved", "lookup": lookup, "possible_matches": possible_matches}
    before_values = None
    if target.get("kind") == "existing":
        before_values = await read_object_props(db, action_ot, str(target["object_id"]))
    return target, possible_matches, before_values


async def merge_actions_chunk(
    db: AsyncSession,
    collector: Collector,
    *,
    output: dict[str, Any],
    mapping: dict[str, Any],
    type_ctx: LoadedTypeContext,
    type_id: str,
    markdown: str,
    chunk_refs: dict[str, str],
    metadata: dict[str, Any],
) -> None:
    own_actions = {
        action_kind_key(type_ctx.actions[str(am["action_type_id"])]): am
        for am in actions_for_type(mapping, type_id, type_ctx.actions)
        if str(am.get("action_type_id")) in type_ctx.actions
    }
    for raw in output.get("actions") or []:
        if not isinstance(raw, dict):
            continue
        am = own_actions.get(str(raw.get("action_type") or "").strip())
        if not am:
            continue
        action = type_ctx.actions[str(am["action_type_id"])]
        action_ot = type_ctx.object_types.get(action.object_type_id)
        if not action_ot:
            continue
        evidence = evidence_for(markdown, raw)
        raw_params = raw.get("params") or {}
        params: dict[str, Any] = {}
        for pname, spec in (am.get("params") or {}).items():
            if not isinstance(spec, dict):
                continue
            origin = spec.get("from")
            if origin == "constant":
                params[pname] = spec.get("value")
            elif origin == "metadata":
                values = _metadata_values(metadata, str(spec.get("field") or ""))
                if values:
                    params[pname] = values[0]
            elif origin == "text":
                value = raw_params.get(pname) if isinstance(raw_params, dict) else None
                if value not in (None, ""):
                    params[pname] = value
            # manual params are filled by the reviewer
        if not params:
            continue
        target, possible_matches, before_values = await resolve_action_target(
            db,
            action=action,
            action_ot=action_ot,
            mapping=mapping,
            raw=raw,
            chunk_refs=chunk_refs,
            metadata=metadata,
        )
        key = (
            f"{action.id}|{json.dumps(target, sort_keys=True, default=str)}|"
            f"{normalized_hash(params)}"
        )
        if key not in collector.action_aggs:
            collector.action_aggs[key] = ActionAgg(
                key=key,
                type_id=action.id,
                params=params,
                conflicts=[],
                target=target,
                possible_matches=possible_matches,
                before_values=before_values,
                evidence=evidence,
            )
            collector.action_order.append(key)
        else:
            ag = collector.action_aggs[key]
            ag.conflicts.extend(merge_properties(ag.params, params))
            ag.evidence = earlier_evidence(ag.evidence, evidence)
            if before_values and not ag.before_values:
                ag.before_values = before_values


def resolve_target_ref(
    ref: dict[str, Any] | None, identity_to_candidate: dict[str, str]
) -> dict[str, Any] | None:
    if not ref:
        return None
    if ref.get("kind") == "candidate_identity":
        cid = identity_to_candidate.get(str(ref.get("identity")))
        return {"kind": "candidate", "candidate_id": cid} if cid else {"kind": "unresolved"}
    return ref
