"""Searching the ontology from one query: the Cypher, the ordering, and how a sample is shaped."""

from __future__ import annotations

from app.services.ontology.object_search import (
    order_results,
    sample_query,
    shape_type_result,
)


def test_the_sample_query_is_the_documented_syntax_over_this_label():
    cypher, params = sample_query("Distributor", "深圳 鼎盛", 3)

    assert "MATCH (n:Distributor)" in cypher
    assert "LIMIT $limit" in cypher
    # Two words are OR by default, one parameter each.
    assert len([key for key in params if key.startswith("s_")]) == 2
    assert params["limit"] == 3


def test_a_shape_without_a_display_property_still_produces_a_usable_hit():
    """An object with no display value is still an object: the id stands in, so the link works."""
    item = shape_type_result(
        object_type_id="ot-1",
        name="Stock",
        api_name="Stock",
        total=5,
        rows=[{"id": "000531.SZ", "name": None}],
        key_properties=["id"],
        display_property="name",
        encode=lambda values: "|".join(str(value) for value in values),
    )

    assert item["total"] == 5
    assert item["sample"] == [{"id": "000531.SZ", "label": ""}]


def test_a_count_is_capped_because_only_the_order_needs_it():
    item = shape_type_result(
        object_type_id="ot-1",
        name="Stock",
        api_name=None,
        total=99999,
        rows=[],
        key_properties=["id"],
        display_property=None,
        encode=lambda values: str(values[0]),
    )

    assert item["total"] == 1000


def test_the_smallest_group_comes_first():
    """The most specific answer is the type that matched least: `广州` in 6 distributors, not in 98 stocks."""
    items = [
        {"object_type_id": "a", "name": "Stock", "total": 98},
        {"object_type_id": "b", "name": "Distributor", "total": 6},
    ]

    assert [item["name"] for item in order_results(items)] == ["Distributor", "Stock"]


def test_only_the_declared_fields_are_searched():
    """`area = 深圳` on 5,597 stocks is not an answer to "深圳": a type declares what is worth searching."""
    from app.services.ontology.searchable import searchable_properties

    class Type:
        search_properties = ["city"]
        display_property = "name"
        key_properties = ["id"]

    assert searchable_properties(Type()) == ["city", "name", "id"]


def test_the_clause_names_the_fields_instead_of_the_whole_node():
    from app.services.ontology.search_query import search_clause

    clause, _params = search_clause("深圳", own_props=["name", "city"])

    assert "keys(n)" not in clause
    assert "['name', 'city']" in clause


def test_a_type_with_nothing_searchable_matches_nothing():
    """Better an empty answer than scanning every field by accident."""
    from app.services.ontology.search_query import search_clause

    clause, _params = search_clause("深圳", own_props=[])

    assert "false" in clause


def test_a_single_hop_searches_the_neighbours_own_fields():
    from app.services.ontology.search_query import search_clause

    clause, _params = search_clause(
        "深圳",
        own_props=["name"],
        link_info={"allocates": ("REL", "out")},
        linked_props={"allocates": ["name", "city"]},
    )

    assert "['name', 'city']" in clause
