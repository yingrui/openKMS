"""Neo4j as query SoT for ontology objects; helpers for MERGE/DELETE and list.

``object_instances`` remains the Action/REST apply queue. Callers sync queue rows
into Neo4j in the same request when a Neo4j data source exists.
"""

from __future__ import annotations

import asyncio
import re
from typing import Any
from urllib.parse import quote, unquote

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.data_source import DataSource
from app.services.ontology_manager.searchable import SearchFields
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.services.platform.boundaries import boundary
from app.services.platform.neo4j_async import NEO4J_ERRORS, run_with_neo4j_driver


def neo4j_safe_label(name: str) -> str:
    """Convert object type name to Neo4j-safe label (alphanumeric, underscore)."""
    return neo4j_safe_rel_type(name, fallback="Node")


def neo4j_safe_rel_type(name: str, *, fallback: str = "relates_to") -> str:
    """Convert a schema name to a Neo4j-safe label / relationship type.

    Case is preserved: link type names are lower_snake_case in Postgres and indexed
    verbatim in Neo4j (e.g. ``governed_by``).
    """
    s = re.sub(r"[^a-zA-Z0-9_]", "_", (name or "").strip())
    return s or fallback


def object_label(obj_type: ObjectType) -> str:
    """The Neo4j node label this object type is indexed under.

    Read from ``ObjectType.neo4j_label``, which is assigned once at creation and never
    rewritten. Renaming the object type therefore changes only the display name; the
    already-indexed nodes stay addressable instead of being orphaned under the old label.

    The name-derived fallback keeps rows created before that column existed readable (the
    migration backfills them to exactly this value).
    """
    stored = getattr(obj_type, "neo4j_label", None)
    if isinstance(stored, str) and stored.strip():
        return stored.strip()
    return neo4j_safe_label(obj_type.name)


def link_rel_type(link_type: LinkType) -> str:
    """The Neo4j relationship type a link type is indexed under (stable, like ``object_label``)."""
    stored = getattr(link_type, "neo4j_rel_type", None)
    if isinstance(stored, str) and stored.strip():
        return stored.strip()
    return neo4j_safe_rel_type(link_type.name)


# Platform object identity on Neo4j (hand-created / Action-managed). Not a schema property.
SYSTEM_RID_PROPERTY = "__rid"


ID_SEPARATOR = "|"


def object_key_properties(obj_type: ObjectType, *, sample_row: dict | None = None) -> list[str]:
    """The properties that identify an object in its source table — one, or several.

    A dataset-backed type names them in ``key_properties`` (e.g. ``[portfolio_id, ts_code]`` for
    a table that is unique on the pair). Fallbacks never pick a *business* column by accident:
    ``id`` first, then a declared property, then a column of the row — in that order.

    A hand-created / Action-managed type has no source table, so its identity is the platform
    ``__rid`` (the queue primary key, the same value Actions call ``object_id``).
    """
    if not getattr(obj_type, "dataset_id", None):
        return [SYSTEM_RID_PROPERTY]
    declared = [
        str(k).strip() for k in (getattr(obj_type, "key_properties", None) or []) if str(k).strip()
    ]
    declared = [k for k in declared if sample_row is None or k in sample_row]
    if declared:
        return declared
    prop_names = [
        p.get("name")
        for p in (getattr(obj_type, "properties", None) or [])
        if isinstance(p, dict) and p.get("name")
    ]
    if "id" in prop_names or (sample_row and "id" in sample_row):
        return ["id"]
    if prop_names:
        return [str(prop_names[0])]
    if sample_row:
        return [str(next(iter(sample_row)))]
    return ["id"]


def encode_object_id(values: list[Any]) -> str:
    """The API id of an object with a (possibly composite) key: `a|b`, each part URL-escaped."""
    return ID_SEPARATOR.join(quote(str(v), safe="") for v in values)


def decode_object_id(object_id: str, key_properties: list[str]) -> list[str]:
    """Split an API id back into its key values. Raises ValueError when the count does not match."""
    parts = str(object_id).split(ID_SEPARATOR)
    if len(parts) != len(key_properties):
        raise ValueError(
            f"id {object_id!r} has {len(parts)} part(s); "
            f"{', '.join(key_properties)} need {len(key_properties)}"
        )
    return [unquote(part) for part in parts]


def link_endpoint_values(
    columns: list[str],
    row: dict,
    *,
    fallback: list[Any] | None = None,
) -> list[Any] | None:
    """Endpoint values for a node, taken from the row the link was derived from.

    A composite key needs every one of its columns in that row; when one is missing the caller
    cannot identify the node and must skip instead of merging into whatever matched.
    """
    values = [row.get(column) for column in columns]
    if any(value is None for value in values):
        return fallback if fallback is not None else None
    return values


def key_map(columns: list[str], values: list[Any]) -> dict[str, Any]:
    """The property map a MERGE / MATCH uses for these key columns."""
    return {column: value for column, value in zip(columns, values, strict=True)}


def object_id_from_props(props: dict | None, key_properties: list[str]) -> str | None:
    """The API id of an object, read from its node properties."""
    if not props:
        return None
    values = [props.get(k) for k in key_properties]
    if any(v is None for v in values):
        return None
    return encode_object_id(values)


def resolve_id_properties(obj_type: ObjectType) -> list[str]:
    """The properties the list/get API id is built from (see ``object_key_properties``)."""
    return object_key_properties(obj_type)


def resolve_write_id_columns(obj_type: ObjectType) -> list[str]:
    """The columns a write MERGEs on — the same identity, never a business column by accident."""
    return object_key_properties(obj_type)


def resolve_neo4j_id_columns_for_row(obj_type: ObjectType, sample_row: dict) -> list[str]:
    """MERGE columns for the dataset index path, from a representative row."""
    return object_key_properties(obj_type, sample_row=sample_row)


def instance_row_for_neo4j(obj_type: ObjectType, instance: ObjectInstance) -> dict[str, Any]:
    """Flat props for MERGE: instance data plus the platform ``__rid`` or the business key values."""
    row = {k: v for k, v in dict(instance.data or {}).items() if k != SYSTEM_RID_PROPERTY}
    columns = resolve_write_id_columns(obj_type)
    if columns == [SYSTEM_RID_PROPERTY]:
        row[SYSTEM_RID_PROPERTY] = instance.id
        return row
    # A dataset-backed overlay row is keyed by the encoded business id; split it back into columns.
    values = decode_object_id(instance.id, columns)
    row.update(key_map(columns, values))
    return row


def flatten_props(props: dict, *, prefix: str = "", depth: int = 0) -> dict:
    """A row as Neo4j properties: nested maps become `parent.child`, because a node cannot hold a map.

    A measure stored inside a JSON blob is unreadable to charts and filters — `kpis.fill_rate` could only ever be a
    string comparison. Flattening keeps the parent in the name, so the same spelling works in a filter, a chart and a
    metric once the property list knows about it.
    """
    out: dict = {}
    for key, value in props.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict) and value and depth < 2:
            out.update(flatten_props(value, prefix=f"{name}.", depth=depth + 1))
        elif isinstance(value, (str, int, float, bool)):
            out[name] = value
        elif isinstance(value, (list, tuple)) and all(
            isinstance(item, (str, int, float, bool)) for item in value
        ):
            out[name] = list(value)
        elif value is None or value == {} or value == []:
            continue
        else:
            # Anything a property cannot hold (a list of maps, a datetime) keeps its old meaning: text.
            out[name] = str(value)
    return out


def merge_object_row_to_neo4j(session, label: str, columns: list[str], row: dict) -> int:
    """MERGE one flat property map into Neo4j. Returns 1 if a node was written, else 0.

    The identity is the whole key, so a table unique on `(portfolio_id, ts_code)` produces one
    node per pair instead of one node per whichever column was configured first.
    """
    props = {k: v for k, v in row.items() if v is not None}
    values = [props.get(column) for column in columns]
    if any(value is None for value in values):
        return 0
    safe_props = flatten_props(props)
    identity = ", ".join(f"`{column}`: $k{i}" for i, column in enumerate(columns))
    params = {f"k{i}": safe_props.get(column) for i, column in enumerate(columns)}
    params["props"] = safe_props
    # `SET n = $props` rather than `+=`: a mirror node holds what its source row holds, and a key the row no longer
    # has must disappear. With `+=` a renamed or flattened column leaves its old value behind, which then reads as
    # current data — the same class of wrongness as a stale node.
    session.run(
        f"MERGE (n:{label} {{{identity}}}) SET n = $props",
        **params,
    )
    return 1


#: Above this many rows the graph is refreshed by the indexing path, not inside a request. A write through an Action
#: returns to the reader immediately, so a stale graph would answer with the state before the write.
ACTION_REFRESH_ROW_LIMIT = 20_000


async def refresh_object_type_from_source(
    db: AsyncSession, obj_type: ObjectType, *, limit: int = ACTION_REFRESH_ROW_LIMIT
) -> bool:
    """Re-read a dataset-backed type into the graph. Returns whether the graph was refreshed.

    An Action that calls a downstream service writes to the **source table**, and the object layer reads the graph —
    so without this the screens that just acted report "nothing changed". Built-in edits already merge the ids they
    touched; a Function's effects are invisible to us, which is why the whole (small) type is re-read.
    """
    from app.services.catalog.datasets.dataset_tables import fetch_dataset_rows, get_dataset_row_count
    from app.services.platform.neo4j_async import open_neo4j_driver

    if not obj_type.dataset_id:
        return False
    total = await get_dataset_row_count(db, obj_type.dataset_id)
    if total > limit:
        return False
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        return False
    label = object_label(obj_type)

    def _write(driver, rows: list[dict], columns: list[str]) -> None:
        with driver.session() as session:
            for row in rows:
                merge_object_row_to_neo4j(session, label, columns, row)

    driver = open_neo4j_driver(neo4j_ds)
    try:
        offset = 0
        while True:
            rows, count = await fetch_dataset_rows(db, obj_type.dataset_id, limit=1000, offset=offset)
            if not rows:
                break
            columns = resolve_neo4j_id_columns_for_row(obj_type, rows[0])
            await asyncio.to_thread(_write, driver, rows, columns)
            offset += len(rows)
            if offset >= count:
                break
    finally:
        driver.close()
    return True


def graph_property_keys(driver, label: str) -> dict[str, str | None]:
    """`{property name: a representative value type}` over the nodes of one label.

    The graph is the read path, so the properties a chart can use are the ones the nodes carry — not only the ones
    the type happens to declare. The two drift apart exactly when a source gains a column (or a nested blob is
    flattened into leaves), and a type that declares nothing is otherwise unusable.
    """
    keys: dict[str, str | None] = {}
    with driver.session() as session:
        for record in session.run(
            f"MATCH (n:{label}) WITH n LIMIT 200 UNWIND keys(n) AS k "
            "RETURN k, collect(valueType(n[k]))[0] AS t"
        ):
            keys[str(record["k"])] = record["t"]
        # A property that only some nodes carry is still real: scan the label fully for names, not for types.
        for record in session.run(f"MATCH (n:{label}) UNWIND keys(n) AS k RETURN DISTINCT k"):
            keys.setdefault(str(record["k"]), None)
    return keys


def _match_map(columns: list[str]) -> str:
    return ", ".join(f"`{column}`: $k{i}" for i, column in enumerate(columns))


def delete_object_node(session, label: str, columns: list[str], values: list[Any]) -> int:
    """DETACH DELETE one node by its (possibly composite) identity. Returns deleted count."""
    result = session.run(
        f"MATCH (n:{label} {{{_match_map(columns)}}}) DETACH DELETE n RETURN count(*) AS c",
        **{f"k{i}": value for i, value in enumerate(values)},
    )
    row = result.single()
    return int(row["c"] or 0) if row else 0


def _search_clause(
    search: str | None,
    link_info: dict | None = None,
    fields: "SearchFields | None" = None,
) -> tuple[list[str], dict]:
    """The documented search syntax: words OR-ed, quotes for a phrase, `NOT` to exclude."""
    from app.services.ontology_manager.search_query import search_clause

    clause, params = search_clause(
        search,
        link_info=link_info,
        own_props=fields.own if fields else None,
        linked_props=fields.linked if fields else None,
    )
    return ([clause] if clause else []), params


def query_object_set(
    driver,
    label: str,
    *,
    search: str | None,
    limit: int,
    offset: int,
    key_properties: list[str],
    filters: list | None = None,
    sort: list | None = None,
    link_info: dict | None = None,
    search_fields: "SearchFields | None" = None,
) -> tuple[list[dict], int]:
    """One page of an object set, and its total size.

    The set is `label + search + filters`, ordered by `sort`; that is the same shape the URL carries, so the
    chart aggregation below runs over exactly the rows this returns.
    """
    parts, params = _search_clause(search, link_info, search_fields)
    from app.services.ontology_manager.object_query import count_query, order_clause, page_query, where_clause

    where, filter_params = where_clause(filters or [], link_info=link_info or {})
    params.update(filter_params)
    if where:
        parts.append(where.removeprefix("WHERE "))
    combined = f"WHERE {' AND '.join(parts)}" if parts else ""
    order = order_clause(sort or [], key_properties=key_properties)
    with driver.session() as session:
        total = session.run(count_query(label, combined), **params).single()["c"] or 0
        result = session.run(
            page_query(label, combined, order), **params, offset=offset, limit=limit
        )

        def _serialize_val(v):
            if v is None:
                return None
            if isinstance(v, (str, int, float, bool)):
                return v
            if hasattr(v, "isoformat"):
                return v.isoformat()
            return str(v)

        rows = []
        for record in result:
            node = record["n"]
            if node is None:
                continue
            props = dict(node) if hasattr(node, "__iter__") and hasattr(node, "keys") else {}
            data = {k: _serialize_val(v) for k, v in props.items() if v is not None}
            row_id = object_id_from_props(data, key_properties)
            if row_id is None:
                # A node missing part of its key is still listed (it exists), by whatever it has.
                row_id = next(iter(data.values()), None) if data else None
            if row_id is not None:
                rows.append({"id": row_id, "data": data})
        return rows, total


def query_neo4j_nodes(
    driver,
    label: str,
    search: str | None,
    limit: int,
    offset: int,
    key_properties: list[str],
    prop_filters: dict[str, str] | None = None,
) -> tuple[list[dict], int]:
    """Legacy entry point: equality filters only. Everything else goes through `query_object_set`."""
    from app.services.ontology_manager.object_query import PropertyFilter

    filters = [
        PropertyFilter(prop=name, op="eq", value=value)
        for name, value in (prop_filters or {}).items()
    ]
    return query_object_set(
        driver,
        label,
        search=search,
        limit=limit,
        offset=offset,
        key_properties=key_properties,
        filters=filters,
    )


def aggregate_object_set(
    driver,
    label: str,
    *,
    prop: str,
    search: str | None,
    filters: list | None,
    link_info: dict | None,
    limit: int = 50,
    buckets: int = 0,
    metric: str = "count",
    measure: str | None = None,
    split: str | None = None,
    compare_filters: list | None = None,
    compare_search: str | None = None,
    chronological: bool = False,
    order: str = "count-desc",
    value_q: str | None = None,
    search_fields: "SearchFields | None" = None,
) -> dict:
    """One chart's data for one property over the current object set.

    A number is read as intervals and everything else as values, decided by the data rather than by a declared type:
    asking for buckets on a text property falls back to the distribution, which is what the caller wanted anyway.
    """
    from app.services.ontology_manager.object_query import (
        aggregate_query,
        histogram_query,
        numeric_extent_query,
        where_clause,
    )

    parts, params = _search_clause(search, link_info, search_fields)
    where, filter_params = where_clause(filters or [], link_info=link_info or {})
    params.update(filter_params)
    if where:
        parts.append(where.removeprefix("WHERE "))
    combined = f"WHERE {' AND '.join(parts)}" if parts else ""

    compare_combined: str | None = None
    if compare_filters is not None or compare_search is not None:
        # The baseline is a *set*, not "the rest": it is built exactly like the current one, with its own parameters,
        # and may overlap it (an object can be in both, and then it counts in both).
        compare_parts, compare_params = _search_clause(compare_search, link_info)
        compare_where, compare_filter_params = where_clause(
            compare_filters or [], link_info=link_info or {}, param_prefix="c"
        )
        params.update(compare_params)
        params.update(compare_filter_params)
        if compare_where:
            compare_parts.append(compare_where.removeprefix("WHERE "))
        compare_combined = f"WHERE {' AND '.join(compare_parts)}" if compare_parts else ""

    if buckets > 0:
        try:
            with driver.session() as session:
                extent = session.run(
                    numeric_extent_query(label, combined, prop, link_info=link_info), **params
                ).single()
        except NEO4J_ERRORS:
            # `toFloat()` refuses a boolean outright — a property that is not a number is not a reason to lose the
            # whole chart, let alone the other charts in the same request. It falls back to a value distribution.
            extent = None
        lo, hi, count, total = (
            (extent["lo"], extent["hi"], extent["c"], extent["total"])
            if extent
            else (None, None, 0, 0)
        )
        if count:
            lo = float(lo)
            hi = float(hi)
            width = (hi - lo) / buckets if hi > lo else 1.0
            with driver.session() as session:
                counts = {
                    int(record["k"]): int(record["c"])
                    for record in session.run(
                        histogram_query(
                            label, combined, prop, lo=lo, width=width, link_info=link_info
                        ),
                        lo=lo,
                        width=width,
                        buckets=buckets,
                        **params,
                    )
                }
            intervals = []
            for index in range(buckets):
                start = lo + index * width
                intervals.append(
                    {
                        "from": round(start, 6),
                        "to": round(start + width, 6),
                        "count": counts.get(index, 0),
                    }
                )
            # `total - count` is how many objects have no number here. A distribution that silently drops them
            # reads as "the set is 14" when it is 18.
            return {
                "prop": prop,
                "buckets": intervals,
                "min": lo,
                "max": hi,
                "counted": count,
                "total": total,
            }

    with driver.session() as session:
        records = list(
            session.run(
                aggregate_query(
                    label,
                    combined,
                    prop,
                    limit=(limit * limit + 1) if split else limit + 1,
                    link_info=link_info,
                    metric=metric,
                    measure=measure,
                    split=split,
                    compare_where=compare_combined,
                    chronological=chronological,
                    order=order,
                    value_q=value_q,
                ),
                **({**params, "valueQ": value_q} if value_q and value_q.strip() else params),
            )
        )
    if split:
        # `limit` is per axis here: a matrix of 20 values × 20 splits is still one chart, and cutting it at 20 cells
        # would silently drop the right-hand columns.
        cell_limit = limit * limit
        compared = compare_combined is not None
        cells = []
        for record in records[:cell_limit]:
            cell = {"value": record["value"], "split": record["split"], "count": record["c"]}
            if metric == "avg":
                cell["measure"] = record["v"] / record["nv"] if record["nv"] else None
            elif metric != "count":
                cell["measure"] = record["v"]
            if compared:
                cell["baseline"] = record["base"]
            cells.append(cell)
        return {
            "prop": prop,
            "split": split,
            "cells": cells,
            "truncated": len(records) > cell_limit,
        }
    if metric == "unique":
        # One number about the set ("how many different tiers"), not a distribution.
        record = records[0] if records else None
        return {
            "prop": prop,
            "unique": int(record["unique"] or 0) if record is not None else 0,
            "values": [],
        }
    if compare_combined is not None:
        rows = []
        for record in records[:limit]:
            row = {
                "value": record["value"],
                "count": record["c"],
                "baseline": record["base"],
            }
            if metric == "avg":
                row["measure"] = (
                    record["v"] / record["nv"] if record["nv"] else None
                )
                row["baseline_measure"] = (
                    record["basv"] / record["basnv"] if record["basnv"] else None
                )
            elif metric not in ("count", "linked"):
                row["measure"] = record["v"]
                row["baseline_measure"] = record["basv"]
            rows.append(row)
        return _chart_result(
        prop,
        rows,
        truncated=len(records) > limit,
        chronological=chronological,
    )

    rows = [
        {"value": record["value"], "count": record["c"]} for record in records[:limit]
    ]
    if metric == "avg":
        # The query carries a mean as sum + count, so that a comparison can combine two sets without averaging two
        # means. One set, one division, here.
        for row, record in zip(rows, records[:limit], strict=True):
            if record["nv"]:
                row["measure"] = record["v"] / record["nv"]
    elif metric not in ("count", "linked"):
        # A value can have objects but no measurement in it; the number is then absent, not zero.
        for row, record in zip(rows, records[:limit], strict=True):
            if record["v"] is not None:
                row["measure"] = record["v"]
    return _chart_result(
        prop,
        rows,
        truncated=len(records) > limit,
        chronological=chronological,
    )


def _chart_result(
    prop: str,
    rows: list[dict],
    *,
    truncated: bool,
    chronological: bool,
) -> dict:
    """One chart's payload. `order` tells the client to draw a trend instead of a ranking.

    """
    result: dict = {"prop": prop, "values": rows, "truncated": truncated}
    if chronological:
        result["order"] = "chronological"
    return result


def ids_satisfying(
    driver,
    label: str,
    key_properties: list[str],
    candidate_ids: list[str],
    filters: list,
    link_info: dict | None = None,
) -> set[str]:
    """Which of `candidate_ids` satisfy `filters` — one query, never one round trip per object.

    This is what makes a submission criterion a *rule* rather than a promise: the set the caller selected is
    intersected with the set the action accepts, before anything is executed.
    """
    from app.services.ontology_manager.object_query import where_clause

    if not candidate_ids or not filters:
        return set(candidate_ids)
    where, params = where_clause(filters, link_info=link_info or {})
    first = key_properties[0]
    candidates = []
    for object_id in candidate_ids:
        values = decode_object_id(object_id, key_properties)
        candidates.append(values[0])
    combined = f"{where} AND " if where else "WHERE "
    projection = ", ".join(f"n.`{column}` AS `{column}`" for column in key_properties)
    query = (
        f"MATCH (n:{label}) {combined}n.`{first}` IN $candidates "
        f"RETURN {projection}"
    )
    with driver.session() as session:
        rows = list(session.run(query, candidates=candidates, **params))
    out: set[str] = set()
    for record in rows:
        values = [record[column] for column in key_properties]
        out.add(encode_object_id(values))
    return out & set(candidate_ids)


def get_neo4j_node_by_id(
    driver, label: str, columns: list[str], values: list[Any]
) -> dict | None:
    """Return node props dict or None."""
    with driver.session() as session:
        result = session.run(
            f"MATCH (n:{label} {{{_match_map(columns)}}}) RETURN n LIMIT 1",
            **{f"k{i}": value for i, value in enumerate(values)},
        )
        record = result.single()
        if not record or record["n"] is None:
            return None
        node = record["n"]
        props = dict(node) if hasattr(node, "__iter__") and hasattr(node, "keys") else {}
        out: dict = {}
        for k, v in props.items():
            if v is None:
                continue
            if isinstance(v, (str, int, float, bool)):
                out[k] = v
            elif hasattr(v, "isoformat"):
                out[k] = v.isoformat()
            else:
                out[k] = str(v)
        return out


async def get_first_neo4j_datasource(db: AsyncSession) -> DataSource | None:
    result = await db.execute(select(DataSource).where(DataSource.kind == "neo4j").limit(1))
    return result.scalar_one_or_none()


def clear_exclusive_flag(
    driver,
    label: str,
    columns: list[str],
    values: list[Any],
    prop: str,
    within: dict[str, Any],
) -> int:
    """Give the flag to one object: clear it on the others in the same group.

    An exclusive action ("adopt this plan") is not a write of one property — it is a statement that at most one object
    per group holds it. Writing `is_selected = true` without clearing the previous holder leaves two adopted plans,
    which is exactly what the action's author said cannot happen. `within` is that group: the properties whose values
    must match (none means "the whole type").
    """
    identity = " AND ".join(f"n.`{column}` = $k{i}" for i, column in enumerate(columns))
    scope = "".join(f" AND n.`{name}` = $w{i}" for i, name in enumerate(within))
    params: dict[str, Any] = {f"k{i}": value for i, value in enumerate(values)}
    params.update({f"w{i}": value for i, value in enumerate(within.values())})
    with driver.session() as session:
        result = session.run(
            f"MATCH (n:{label}) WHERE n.`{prop}` = true AND NOT ({identity}){scope} "
            f"SET n.`{prop}` = false RETURN count(n) AS cleared",
            **params,
        )
        record = result.single()
        return int(record["cleared"]) if record and record["cleared"] is not None else 0


def neighbours_of_object(
    driver,
    label: str,
    columns: list[str],
    values: list[Any],
    groups: dict[tuple[str, str, str], int],
    offset: int = 0,
    where: str = "",
    where_params: dict[str, Any] | None = None,
) -> dict[tuple[str, str, str], tuple[list[dict], int]]:
    """The objects one hop away, per `(rel_type, direction, target_label)`: the page of rows and the total count.

    This is what an Object View shows under "linked objects": not a search, just the neighbours of one node. `offset`
    pages through a group larger than the requested `limit`. The count is returned with the page because a Search
    Around menu shows it next to the relation ("1,620 AllocationScenario") before anything is expanded.
    """
    out: dict[tuple[str, str, str], tuple[list[dict], int]] = {}
    with driver.session() as session:
        for (rel, direction, target_label), limit in groups.items():
            arrow = f"-[:{rel}]->" if direction == "out" else f"<-[:{rel}]-"
            params = {f"k{i}": value for i, value in enumerate(values)}
            params.update(where_params or {})
            result = session.run(
                f"MATCH (n:{label} {{{_match_map(columns)}}}){arrow}(m:{target_label}) {where} "
                f"RETURN m SKIP $offset LIMIT $limit",
                **params,
                offset=offset,
                limit=limit + 1,
            )
            rows = []
            for record in result:
                node = record["m"]
                if node is not None:
                    rows.append(flatten_props(dict(node)) if hasattr(node, "keys") else {})
            counted = session.run(
                f"MATCH (n:{label} {{{_match_map(columns)}}}){arrow}(m:{target_label}) {where} "
                f"RETURN count(m) AS c",
                **params,
            ).single()
            total = int(counted["c"]) if counted and counted["c"] is not None else 0
            out[(rel, direction, target_label)] = (rows, total)
    return out


def walk_objects(
    driver,
    label: str,
    columns: list[str],
    values: list[Any],
    steps: list[dict[str, Any]],
    row_limit: int = 500,
) -> tuple[list[int], list[list[dict]]]:
    """Follow a chain of link types from one node.

    ``steps`` is a list of ``{rel_type, direction, label, where, params}`` (``where`` is a clause without the WHERE
    keyword, over that step's target variable ``n{i}``). One pattern — ``(n0)-[r1]->(n1)-[r2]->(n2)…`` — so a filter on
    a later step narrows every earlier step's count, as Vertex's Search Around panel does.

    Returns ``(counts, rows)``: the distinct count at each step among rows that complete the whole chain, and a bounded
    page of completed chains as ``[[props of n1, ..., props of nK], ...]``.
    """
    if not steps:
        return [], []
    params: dict[str, Any] = {f"k{i}": value for i, value in enumerate(values)}
    pattern = f"(n0:{label} {{{_match_map(columns)}}})"
    wheres: list[str] = []
    for index, step in enumerate(steps, start=1):
        rel_type = step["rel_type"]
        arrow = f"-[r{index}:{rel_type}]->" if step["direction"] == "out" else f"<-[r{index}:{rel_type}]-"
        pattern += f"{arrow}(n{index}:{step['label']})"
        clause = step.get("where") or ""
        if clause:
            wheres.append(clause)
        params.update(step.get("params") or {})
    where = f"WHERE {' AND '.join(wheres)} " if wheres else ""
    counts_clause = ", ".join(f"count(DISTINCT n{i}) AS c{i}" for i in range(1, len(steps) + 1))
    returns = ", ".join(f"n{i}" for i in range(1, len(steps) + 1))
    with driver.session() as session:
        record = session.run(
            f"MATCH {pattern} {where}RETURN {counts_clause}",
            **params,
        ).single()
        counts = [
            int(record[f"c{i}"]) if record and record[f"c{i}"] is not None else 0
            for i in range(1, len(steps) + 1)
        ]
        rows: list[list[dict]] = []
        result = session.run(
            f"MATCH {pattern} {where}RETURN DISTINCT {returns} LIMIT $row_limit",
            **params,
            row_limit=row_limit,
        )
        for rec in result:
            nodes: list[dict] = []
            for i in range(1, len(steps) + 1):
                node = rec[f"n{i}"]
                nodes.append(flatten_props(dict(node)) if hasattr(node, "keys") else {})
            rows.append(nodes)
    return counts, rows


def shortest_path_between(
    driver,
    left_label: str,
    left_columns: list[str],
    left_values: list[Any],
    right_label: str,
    right_columns: list[str],
    right_values: list[Any],
    max_hops: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]] | None:
    """The shortest chain of relationships between two nodes, or None when they are not that close.

    Undirected: "how are these two connected" does not depend on how the link type was declared. ``max_hops`` is an
    integer literal because Cypher takes no parameter in a variable-length bound; the API clamps it.
    """
    left_map = ", ".join(f"`{column}`: $l{i}" for i, column in enumerate(left_columns))
    right_map = ", ".join(f"`{column}`: $r{i}" for i, column in enumerate(right_columns))
    params = {f"l{i}": value for i, value in enumerate(left_values)}
    params.update({f"r{i}": value for i, value in enumerate(right_values)})
    with driver.session() as session:
        record = session.run(
            f"MATCH (a:{left_label} {{{left_map}}}), (b:{right_label} {{{right_map}}}) "
            f"MATCH p = shortestPath((a)-[*..{int(max_hops)}]-(b)) "
            "RETURN p LIMIT 1",
            **params,
        ).single()
        if not record or record["p"] is None:
            return None
        path = record["p"]
        nodes = [
            {
                "labels": list(node.labels),
                "element_id": node.element_id,
                "props": flatten_props(dict(node)) if hasattr(node, "keys") else {},
            }
            for node in path.nodes
        ]
        rels = [
            {
                "type": rel.type,
                "start": rel.start_node.element_id,
                "end": rel.end_node.element_id,
            }
            for rel in path.relationships
        ]
        return nodes, rels


def links_between_objects(
    driver,
    rel_type: str,
    source_label: str,
    source_columns: list[str],
    source_keys: list[tuple[str, ...]],
    target_label: str,
    target_columns: list[str],
    target_keys: list[tuple[str, ...]],
) -> list[tuple[tuple[str, ...], tuple[str, ...]]]:
    """Which of the given source objects are linked to which of the given target objects, one link type.

    Both endpoints come from a known set, so the Cypher narrows by each key column and Python enforces the exact
    (possibly composite) key pairs. Returns ``(source key values, target key values)`` pairs, one per link.
    """
    if not source_keys or not target_keys:
        return []
    wanted_source = {tuple(key) for key in source_keys}
    wanted_target = {tuple(key) for key in target_keys}
    where: list[str] = []
    params: dict[str, Any] = {}
    for i, column in enumerate(source_columns):
        where.append(f"a.`{column}` IN $a{i}")
        params[f"a{i}"] = [key[i] for key in source_keys]
    for i, column in enumerate(target_columns):
        where.append(f"b.`{column}` IN $b{i}")
        params[f"b{i}"] = [key[i] for key in target_keys]
    out: list[tuple[tuple[str, ...], tuple[str, ...]]] = []
    seen: set[tuple[tuple[str, ...], tuple[str, ...]]] = set()
    with driver.session() as session:
        result = session.run(
            f"MATCH (a:{source_label})-[:{rel_type}]->(b:{target_label}) "
            f"WHERE {' AND '.join(where)} RETURN a, b",
            **params,
        )
        for record in result:
            a, b = record["a"], record["b"]
            src_key = tuple("" if a[c] is None else str(a[c]) for c in source_columns)
            tgt_key = tuple("" if b[c] is None else str(b[c]) for c in target_columns)
            if src_key not in wanted_source or tgt_key not in wanted_target:
                continue
            pair = (src_key, tgt_key)
            if pair in seen:
                continue
            seen.add(pair)
            out.append(pair)
    return out


async def fetch_object_from_neo4j(
    db: AsyncSession,
    obj_type: ObjectType,
    object_id: str,
) -> dict | None:
    """Load one object node props from Neo4j, or None if no DS / not found."""
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        return None
    label = object_label(obj_type)
    columns = resolve_write_id_columns(obj_type)
    try:
        values = decode_object_id(object_id, columns)
    except ValueError:
        return None

    def _query(driver):
        return get_neo4j_node_by_id(driver, label, columns, values)

    # Best-effort read: an unreachable or mis-configured mirror means "not found" here; the
    # mutation paths below are the ones that report Neo4j failures.
    with boundary("read an object from Neo4j") as failed:
        props = await run_with_neo4j_driver(neo4j_ds, _query)
    return None if failed else props


async def resolve_object_props_for_action(
    db: AsyncSession,
    obj_type: ObjectType,
    object_id: str,
) -> tuple[str, dict] | None:
    """Resolve Action object_id to (canonical_id, props).

    Prefer Neo4j by write id column; fall back to apply-queue row.
    """
    props = await fetch_object_from_neo4j(db, obj_type, object_id)
    if props is not None:
        canonical = object_id_from_props(props, resolve_write_id_columns(obj_type)) or object_id
        return canonical, props

    instance = await db.get(ObjectInstance, object_id)
    if instance and instance.object_type_id == obj_type.id:
        return instance.id, dict(instance.data or {})
    return None


async def sync_queue_ids_to_neo4j(
    db: AsyncSession,
    obj_type: ObjectType,
    *,
    upsert_ids: list[str],
    delete_ids: list[str],
) -> None:
    """Same-request sync: MERGE upsert ids from queue; DETACH DELETE delete ids.

    No-op when there is no Neo4j data source. Raises on Neo4j errors so callers
    can mark the Action/REST write as failed after the queue commit path.
    """
    if not upsert_ids and not delete_ids:
        return
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        return

    label = object_label(obj_type)
    columns = resolve_write_id_columns(obj_type)
    rows: list[dict] = []
    for oid in upsert_ids:
        inst = await db.get(ObjectInstance, oid)
        if not inst or inst.object_type_id != obj_type.id:
            continue
        rows.append(instance_row_for_neo4j(obj_type, inst))
    delete_vals: list[list[Any]] = []
    for oid in delete_ids:
        try:
            delete_vals.append(decode_object_id(oid, columns))
        except ValueError:
            continue

    def _run(driver) -> None:
        with driver.session() as session:
            for row in rows:
                merge_object_row_to_neo4j(session, label, columns, row)
            for values in delete_vals:
                delete_object_node(session, label, columns, values)

    await run_with_neo4j_driver(neo4j_ds, _run)


async def sync_edit_apply_result_to_neo4j(
    db: AsyncSession,
    obj_type: ObjectType,
    applied: dict,
) -> None:
    """Sync create/modify/delete ids from an EditApplyResult.as_dict() payload."""
    await sync_queue_ids_to_neo4j(
        db,
        obj_type,
        upsert_ids=list(applied.get("created_ids") or []) + list(applied.get("modified_ids") or []),
        delete_ids=list(applied.get("deleted_ids") or []),
    )


# --- Link instances ---------------------------------------------------------
#
# A link is an edge between two *object* nodes, so both ends are keyed by the same identity the
# object layer writes (`resolve_write_id_column`: `__rid` for hand-created types, the business key
# for dataset-backed ones). Reading a link therefore uses that key too — the endpoint value a link
# reports is the same id the object API shows for that object.


def link_endpoint_keys(
    source_type: ObjectType, target_type: ObjectType
) -> tuple[list[str], list[str]]:
    """The properties each end of a relationship is matched on (1..n per end)."""
    return resolve_write_id_columns(source_type), resolve_write_id_columns(target_type)


def _endpoint_map(side: str, columns: list[str]) -> str:
    """`a: $s0, b: $s1` — the parameter names the callers bind."""
    return ", ".join(f"`{column}`: ${side}{i}" for i, column in enumerate(columns))


def merge_link_between_nodes(
    session,
    *,
    src_label: str,
    tgt_label: str,
    rel_type: str,
    src_columns: list[str],
    tgt_columns: list[str],
    src_values: list[Any],
    tgt_values: list[Any],
) -> bool:
    """MERGE one relationship between two existing nodes. False when an endpoint is missing."""
    params = {f"src_{i}": v for i, v in enumerate(src_values)}
    params.update({f"tgt_{i}": v for i, v in enumerate(tgt_values)})
    result = session.run(
        f"MATCH (a:{src_label} {{{_endpoint_map('src', src_columns)}}}) "
        f"MATCH (b:{tgt_label} {{{_endpoint_map('tgt', tgt_columns)}}}) "
        f"MERGE (a)-[r:{rel_type}]->(b) RETURN count(r) AS c",
        **params,
    )
    row = result.single()
    return bool(row and row["c"])


def delete_link_between_nodes(
    session,
    *,
    src_label: str,
    tgt_label: str,
    rel_type: str,
    src_columns: list[str],
    tgt_columns: list[str],
    src_values: list[Any],
    tgt_values: list[Any],
) -> int:
    """DELETE the relationship(s) between two nodes. Returns how many were removed."""
    params = {f"src_{i}": v for i, v in enumerate(src_values)}
    params.update({f"tgt_{i}": v for i, v in enumerate(tgt_values)})
    result = session.run(
        f"MATCH (a:{src_label} {{{_endpoint_map('src', src_columns)}}})"
        f"-[r:{rel_type}]->"
        f"(b:{tgt_label} {{{_endpoint_map('tgt', tgt_columns)}}}) DELETE r",
        **params,
    )
    return int(result.consume().counters.relationships_deleted)


async def sync_link_instances_to_neo4j(
    db: AsyncSession,
    link_type: LinkType,
    source_type: ObjectType,
    target_type: ObjectType,
    *,
    upsert: list[tuple[str, str]],
    delete: list[tuple[str, str]],
) -> None:
    """Same-request sync of hand-created links: MERGE / delete the edge in the graph.

    No-op when there is no Neo4j data source. Raises ValueError when an endpoint node is not in
    the graph yet — a link to a node nothing can read is worse than a failed write, and the caller
    turns it into "index these types first". Other Neo4j failures propagate as-is.
    """
    if not upsert and not delete:
        return
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        return

    src_label = object_label(source_type)
    tgt_label = object_label(target_type)
    rel_type = link_rel_type(link_type)
    src_columns, tgt_columns = link_endpoint_keys(source_type, target_type)

    # An object's API id is its (possibly composite) key value(s): `__rid` for hand-created types,
    # the business key columns for dataset-backed ones.
    def _pairs(pairs: list[tuple[str, str]]) -> list[tuple[list[Any], list[Any]]]:
        out: list[tuple[list[Any], list[Any]]] = []
        for source_id, target_id in pairs:
            try:
                out.append(
                    (
                        decode_object_id(source_id, src_columns),
                        decode_object_id(target_id, tgt_columns),
                    )
                )
            except ValueError:
                continue
        return out

    upsert_vals = _pairs(upsert)
    delete_vals = _pairs(delete)
    missing: list[str] = []

    def _run(driver) -> None:
        with driver.session() as session:
            for src_values, tgt_values in upsert_vals:
                if not merge_link_between_nodes(
                    session,
                    src_label=src_label,
                    tgt_label=tgt_label,
                    rel_type=rel_type,
                    src_columns=src_columns,
                    tgt_columns=tgt_columns,
                    src_values=src_values,
                    tgt_values=tgt_values,
                ):
                    missing.append(
                        f"{encode_object_id(src_values)} -> {encode_object_id(tgt_values)}"
                    )
            for src_values, tgt_values in delete_vals:
                delete_link_between_nodes(
                    session,
                    src_label=src_label,
                    tgt_label=tgt_label,
                    rel_type=rel_type,
                    src_columns=src_columns,
                    tgt_columns=tgt_columns,
                    src_values=src_values,
                    tgt_values=tgt_values,
                )

    await run_with_neo4j_driver(neo4j_ds, _run)
    if missing:
        raise ValueError(
            "An endpoint of this link is not in the ontology graph yet ("
            + ", ".join(missing[:3])
            + "). Index the object types, then link them."
        )


# --- Pruning -----------------------------------------------------------------
#
# MERGE-only indexing never removes a node or edge, so a deleted source row leaves a phantom that
# keeps answering queries. Pruning is **opt-in** (`?prune=true`): it deletes what this run did not
# write, which is exactly what a mirror of an owned table wants — and exactly what a hand-maintained
# graph must not do by accident.

PRUNE_KEY_LIMIT = 100_000


def prune_refused_reason(keep: set | list) -> str | None:
    """Why pruning must be skipped, or None when it is safe to run.

    An empty keep-set means the source produced no rows. That is far more often a broken read than
    an instruction to delete every node under the label, so the prune declines and says so.
    """
    if not keep:
        return "the source produced no rows; refusing to delete every node"
    if len(keep) > PRUNE_KEY_LIMIT:
        return f"more than {PRUNE_KEY_LIMIT} keys to keep; prune a mirror type, not a fact table"
    return None


def prune_object_nodes(session, *, label: str, columns: list[str], keep: set[str]) -> int:
    """DETACH DELETE nodes of `label` whose encoded identity is not in `keep`.

    `keep` holds the API ids this run wrote (`encode_object_id`), so a composite key prunes as
    one identity instead of one column at a time.
    """
    # A node **without** the identity column cannot be the object it claims to be — and `NOT toString(null) IN
    # $keep` is null, so it would survive the comparison. Those are the orphan shells left by a writer that merged
    # on a different column; deleting them is the point of pruning a mirror.
    if len(columns) == 1:
        result = session.run(
            f"MATCH (n:{label}) "
            f"WHERE n.`{columns[0]}` IS NULL OR NOT toString(n.`{columns[0]}`) IN $keep "
            "DETACH DELETE n",
            keep=list(keep),
        )
        return int(result.consume().counters.nodes_deleted)
    # Composite: keep-list is encoded ids, so compare against the node's encoded key.
    parts = " + '|' + ".join(
        f"toString(n.`{column}`)" for column in columns
    )
    missing = " OR ".join(f"n.`{column}` IS NULL" for column in columns)
    result = session.run(
        f"MATCH (n:{label}) WHERE {missing} OR NOT ({parts}) IN $keep DETACH DELETE n",
        keep=list(keep),
    )
    return int(result.consume().counters.nodes_deleted)


def prune_link_relationships(
    session,
    *,
    src_label: str,
    tgt_label: str,
    rel_type: str,
    src_key: str,
    tgt_key: str,
    keep: set,
) -> int:
    """DELETE edges of this type whose endpoint pair was not written. Returns edges deleted."""
    pairs = [[str(src), str(tgt)] for src, tgt in keep]
    result = session.run(
        f"MATCH (a:{src_label})-[r:{rel_type}]->(b:{tgt_label}) "
        f"WHERE NOT [toString(a.`{src_key}`), toString(b.`{tgt_key}`)] IN $keep "
        f"DELETE r",
        keep=pairs,
    )
    return int(result.consume().counters.relationships_deleted)
