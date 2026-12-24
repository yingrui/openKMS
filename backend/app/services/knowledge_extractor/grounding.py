"""Grounding lookups: resolve a model-supplied name/key to existing ontology objects.

The model never returns object ids; it returns a name or key property values, and the server resolves them through
the key, the display property or a contains search (graph first, queue rows as fallback).
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.services.knowledge_extractor.mapping import object_key_properties
from app.services.ontology_manager.object_neo4j_store import (
    encode_object_id,
    fetch_object_from_neo4j,
    get_first_neo4j_datasource,
    object_label,
)
from app.services.ontology_manager.object_query import PropertyFilter, page_query, where_clause
from app.services.platform.neo4j_async import NEO4J_ERRORS, run_with_neo4j_driver

LOOKUP_SAMPLE = 5


def _lookup_text(lookup: dict[str, Any]) -> str | None:
    for key in ("name", "title", "display", "label"):
        value = lookup.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


async def _search_objects_by_property(
    db: AsyncSession, ot: ObjectType, prop: str, text: str
) -> list[dict[str, Any]]:
    """Top existing objects of `ot` whose `prop` contains `text`. Graph first, queue rows as fallback."""
    results: list[dict[str, Any]] = []
    neo4j_ds = await get_first_neo4j_datasource(db)
    if neo4j_ds:
        label = object_label(ot)
        flt = PropertyFilter(prop=prop, op="contains", value=text)
        where, params = where_clause([flt], link_info={})
        cypher = page_query(label, where, order="")
        params.update({"offset": 0, "limit": LOOKUP_SAMPLE})
        def _query(driver):
            with driver.session() as session:
                return [dict(record["n"]) for record in session.run(cypher, **params)]

        try:
            results = await run_with_neo4j_driver(neo4j_ds, _query)
        except NEO4J_ERRORS:
            results = []
    if results:
        return results
    rows = (
        await db.execute(
            select(ObjectInstance)
            .where(ObjectInstance.object_type_id == ot.id)
            .order_by(ObjectInstance.updated_at.desc())
            .limit(200)
        )
    ).scalars().all()
    needle = text.lower()
    for row in rows:
        value = (row.data or {}).get(prop)
        if value is not None and needle in str(value).lower():
            results.append({"__object_id": row.id, **(row.data or {})})
            if len(results) >= LOOKUP_SAMPLE:
                break
    return results


async def find_existing_matches(
    db: AsyncSession, ot: ObjectType, lookup: dict[str, Any]
) -> list[dict[str, Any]]:
    """Resolve a name/key lookup against existing objects, without trusting a model-supplied id.

    Returns up to `LOOKUP_SAMPLE` objects as `{id, label, props}`. A length-1 list is a resolved target; 0 or >1
    stays a question for the reviewer.
    """
    if not isinstance(lookup, dict) or not lookup:
        return []
    key_props = object_key_properties(ot)
    resolved_props = {str(k): v for k, v in lookup.items() if v not in (None, "")}

    # 1. Complete key values → the object's API id, checked in the graph (or the queue row).
    if key_props and all(k in resolved_props for k in key_props):
        object_id = encode_object_id([resolved_props[k] for k in key_props])
        props = await fetch_object_from_neo4j(db, ot, object_id)
        if props is not None:
            return [{"id": object_id, "label": _label_for(ot, props), "props": props}]
        row = await db.get(ObjectInstance, object_id)
        if row and row.object_type_id == ot.id:
            return [{"id": row.id, "label": _label_for(ot, row.data or {}), "props": row.data or {}}]

    # 2. Any matching declared property (display / search / key).
    searchable = [ot.display_property] if ot.display_property else []
    if not searchable:
        searchable = list(resolved_props.keys())
    for prop in searchable:
        if not prop:
            continue
        text = resolved_props.get(prop) or _lookup_text(resolved_props)
        if not text:
            continue
        found = await _search_objects_by_property(db, ot, prop, str(text))
        if found:
            columns = resolve_id_columns(ot)
            out = []
            for props in found:
                oid = _object_id_from_props(props, columns, key_props)
                if oid:
                    out.append({"id": oid, "label": _label_for(ot, props), "props": props})
                if len(out) >= LOOKUP_SAMPLE:
                    break
            if out:
                return out
    return []


def resolve_id_columns(ot: ObjectType) -> list[str]:
    cols = object_key_properties(ot)
    return cols or ["id"]


def _object_id_from_props(props: dict[str, Any], columns: list[str], key_props: list[str]) -> str | None:
    if isinstance(props.get("__object_id"), str):
        return props["__object_id"]
    values = [props.get(c) for c in columns]
    if all(v not in (None, "") for v in values):
        return encode_object_id(values)
    return None


def _label_for(ot: ObjectType, props: dict[str, Any]) -> str:
    if ot.display_property and props.get(ot.display_property) is not None:
        return str(props[ot.display_property])
    for kp in object_key_properties(ot):
        if props.get(kp) is not None:
            return str(props[kp])
    return str(props.get("id") or props.get("__object_id") or "")
