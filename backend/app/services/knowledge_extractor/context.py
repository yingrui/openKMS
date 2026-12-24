"""Type context (object/link/action types + Action input schemas) shared by extraction, checks and apply."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import KnowledgeExtractorCandidate
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType, OntologyFunction, OntologyFunctionVersion
from app.services.knowledge_extractor.mapping import action_param_schema
from app.services.ontology_manager.object_neo4j_store import fetch_object_from_neo4j


@dataclass
class LoadedTypeContext:
    object_types: dict[str, ObjectType] = field(default_factory=dict)
    link_types: dict[str, LinkType] = field(default_factory=dict)
    actions: dict[str, OntologyActionType] = field(default_factory=dict)
    action_schemas: dict[str, dict[str, Any]] = field(default_factory=dict)


async def _load_action_schema(
    db: AsyncSession, at: OntologyActionType, ot: ObjectType, functions: dict[str, OntologyFunction]
) -> dict[str, Any]:
    fn_schema: dict | None = None
    if at.rule_type == "function" and at.function_id:
        fn = functions.get(at.function_id)
        if fn and fn.published_version_id:
            ver = await db.get(OntologyFunctionVersion, fn.published_version_id)
            if ver and isinstance(ver.input_schema, dict):
                fn_schema = ver.input_schema
    return action_param_schema(at, ot, fn_schema)


async def load_type_context(
    db: AsyncSession, mapping: dict[str, Any], all_objects: dict[str, ObjectType] | None = None
) -> LoadedTypeContext:
    ctx = LoadedTypeContext()
    if all_objects is not None:
        ctx.object_types.update(all_objects)
    type_ids: set[str] = set()
    link_ids: set[str] = set()
    action_ids: set[str] = set()
    for om in mapping.get("objects") or []:
        if isinstance(om, dict) and om.get("object_type_id"):
            type_ids.add(str(om["object_type_id"]))
    for lm in mapping.get("links") or []:
        if isinstance(lm, dict) and lm.get("link_type_id"):
            link_ids.add(str(lm["link_type_id"]))
    for am in mapping.get("actions") or []:
        if isinstance(am, dict) and am.get("action_type_id"):
            action_ids.add(str(am["action_type_id"]))

    if link_ids:
        for lt in (await db.execute(select(LinkType).where(LinkType.id.in_(link_ids)))).scalars().all():
            ctx.link_types[lt.id] = lt
            type_ids.add(lt.source_object_type_id)
            type_ids.add(lt.target_object_type_id)
    if action_ids:
        for at in (
            await db.execute(select(OntologyActionType).where(OntologyActionType.id.in_(action_ids)))
        ).scalars().all():
            ctx.actions[at.id] = at
            type_ids.add(at.object_type_id)
    missing_types = {t for t in type_ids if t not in ctx.object_types}
    if missing_types:
        for ot in (await db.execute(select(ObjectType).where(ObjectType.id.in_(missing_types)))).scalars().all():
            ctx.object_types[ot.id] = ot

    fn_ids = {a.function_id for a in ctx.actions.values() if a.rule_type == "function" and a.function_id}
    functions: dict[str, OntologyFunction] = {}
    if fn_ids:
        for fn in (await db.execute(select(OntologyFunction).where(OntologyFunction.id.in_(fn_ids)))).scalars().all():
            functions[fn.id] = fn
    for at in ctx.actions.values():
        ot = ctx.object_types.get(at.object_type_id)
        if ot:
            ctx.action_schemas[at.id] = await _load_action_schema(db, at, ot, functions)
    return ctx


async def extend_context_from_candidates(
    db: AsyncSession, type_ctx: LoadedTypeContext, run_candidates: list[KnowledgeExtractorCandidate]
) -> None:
    """A manual candidate (or a later mapping edit) may name a type the mapping snapshot never loaded."""
    for row in run_candidates:
        if row.kind == "object" and row.type_id not in type_ctx.object_types:
            ot = await db.get(ObjectType, row.type_id)
            if ot:
                type_ctx.object_types[ot.id] = ot
        elif row.kind == "link" and row.type_id not in type_ctx.link_types:
            lt = await db.get(LinkType, row.type_id)
            if lt:
                type_ctx.link_types[lt.id] = lt
                for ot_id in (lt.source_object_type_id, lt.target_object_type_id):
                    if ot_id not in type_ctx.object_types:
                        ot = await db.get(ObjectType, ot_id)
                        if ot:
                            type_ctx.object_types[ot.id] = ot
        elif row.kind == "action" and row.type_id not in type_ctx.actions:
            at = await db.get(OntologyActionType, row.type_id)
            if at:
                type_ctx.actions[at.id] = at
                ot = type_ctx.object_types.get(at.object_type_id) or await db.get(
                    ObjectType, at.object_type_id
                )
                if ot:
                    type_ctx.object_types[ot.id] = ot
                    type_ctx.action_schemas[at.id] = action_param_schema(at, ot, None)


async def read_object_props(
    db: AsyncSession, ot: ObjectType, object_id: str
) -> dict[str, Any] | None:
    """Current properties of an object: graph first, then the queued row."""
    props = await fetch_object_from_neo4j(db, ot, object_id)
    if props is not None:
        return dict(props)
    row = await db.get(ObjectInstance, object_id)
    if row and row.object_type_id == ot.id:
        return dict(row.data or {})
    return None
