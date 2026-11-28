"""Finding objects across types, from one query.

Inside an exploration the search box asks one type a question. The explorer's home has the harder question — "where in
the ontology is 深圳鼎盛?" — and answering it means asking every type, ordering the answers, and showing a sample of
each. That is this module: the Cypher and the shaping, with no HTTP and no policy.
"""

from __future__ import annotations

from typing import Any

from app.services.ontology.search_query import search_clause

#: How many objects one type contributes to a sample, and how many types are asked at all.
DEFAULT_PER_TYPE = 3
MAX_PER_TYPE = 10
MAX_TYPES = 60
#: A count past this is reported as "this many at least": the ordering only needs to know which is bigger.
COUNT_CEILING = 1000


def sample_query(
    label: str, text: str, limit: int, own_props: list[str] | None = None
) -> tuple[str, dict[str, Any]]:
    """`(cypher, params)` for up to `limit` matching nodes of one type.

    One hop is deliberately absent: this answers "which objects are here", and a match through a neighbour would name
    an object whose own text has nothing to do with the query.
    """
    where, params = search_clause(text, own_props=own_props)
    cypher = f"MATCH (n:{label}) WHERE {where} RETURN n LIMIT $limit"
    params["limit"] = limit
    return cypher, params


def count_query(
    label: str, text: str, own_props: list[str] | None = None
) -> tuple[str, dict[str, Any]]:
    """`(cypher, params)` for how many nodes of one type match, capped at `COUNT_CEILING`."""
    where, params = search_clause(text, own_props=own_props)
    cypher = f"MATCH (n:{label}) WHERE {where} RETURN count(n) AS total"
    return cypher, params


def shape_type_result(
    *,
    object_type_id: str,
    name: str,
    api_name: str | None,
    total: int,
    rows: list[dict[str, Any]],
    key_properties: list[str],
    display_property: str | None,
    encode,
) -> dict[str, Any]:
    """One type's answer: how many matched, and a few of them by name.

    A sample row that has no display value is still an object — the id stands in, so a link to it is always usable.
    """
    sample = []
    for row in rows:
        key_values = [row.get(prop) for prop in key_properties]
        label = row.get(display_property) if display_property else None
        sample.append({"id": encode(key_values), "label": str(label) if label is not None else ""})
    return {
        "object_type_id": object_type_id,
        "name": name,
        "api_name": api_name,
        "total": min(total, COUNT_CEILING),
        "sample": sample,
    }


def order_results(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Fewest matches first: the smallest group is the most specific answer to what was typed.

    (Palantir puts prominent types first; a type is not prominent here, so the order is only this.)
    """
    return sorted(items, key=lambda item: (item["total"], item["name"].lower()))
