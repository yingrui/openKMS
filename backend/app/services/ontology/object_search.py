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


def rank_value(row: dict[str, Any], display_property: str | None, text: str) -> tuple[int, int]:
    """How well one row answers the query: `(tier, -length_of_the_name)`.

    Tier 0 is "the name starts with what was typed" — the reader's usual intent; 1 is "the name contains it"; 2 is "it
    matched somewhere else in the object". Without this the three samples of `党` were whichever three Neo4j returned
    first, and 「党的二十届五中全会」 looked no better than 「民主党赢下得州州长」.
    """
    term = _primary_term(text)
    name = row.get(display_property) if display_property else None
    haystack = str(name).lower() if name is not None else ""
    if haystack and term:
        if haystack.startswith(term):
            return (0, len(haystack))
        if term in haystack:
            return (1, len(haystack))
    return (2, len(haystack))


def matched_field(row: dict[str, Any], props: list[str] | None, text: str) -> str | None:
    """Which field made this row a match, so the sample can say why instead of looking arbitrary.

    Every OR-ed word is tried, longest first: `党 选举` must still say `name` for a row that only holds 党.
    """
    names = props if props else list(row.keys())
    for term in _terms(text):
        for name in names:
            value = row.get(name)
            if value is not None and term in str(value).lower():
                return name
    return None


def _terms(text: str) -> list[str]:
    """The words a row must contain to match, longest first, negations excluded."""
    from app.services.ontology.search_query import parse_search

    terms = [term.text.lower() for group in parse_search(text) for term in group if not term.negated]
    return sorted(set(terms), key=len, reverse=True)


def _primary_term(text: str) -> str:
    """The longest word that must be found — a phrase, or one of the OR-ed words. Negations are not matches."""
    terms = _terms(text)
    return terms[0] if terms else ""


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
    text: str = "",
    search_props: list[str] | None = None,
    per_type: int = DEFAULT_PER_TYPE,
) -> dict[str, Any]:
    """One type's answer: how many matched, and the best few of them by name.

    A sample row that has no display value is still an object — the id stands in, so a link to it is always usable.
    """
    ranked = sorted(rows, key=lambda row: rank_value(row, display_property, text))
    sample = []
    for row in ranked[:per_type]:
        key_values = [row.get(prop) for prop in key_properties]
        label = row.get(display_property) if display_property else None
        sample.append(
            {
                "id": encode(key_values),
                "label": str(label) if label is not None else "",
                "matched": matched_field(row, search_props, text),
            }
        )
    return {
        "object_type_id": object_type_id,
        "name": name,
        "api_name": api_name,
        "total": min(total, COUNT_CEILING),
        #: The number is a floor once it hits the ceiling; the caller must not present it as an exact count.
        "capped": total > COUNT_CEILING,
        "sample": sample,
    }


def order_results(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Fewest matches first: the smallest group is the most specific answer to what was typed.

    (Palantir puts prominent types first; a type is not prominent here, so the order is only this.)
    """
    return sorted(items, key=lambda item: (item["total"], item["name"].lower()))
