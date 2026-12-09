"""Searching the ontology from one query: the Cypher, the ordering, and how a sample is shaped."""

from __future__ import annotations

from app.services.ontology_manager.object_search import (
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
    assert item["capped"] is False
    assert item["sample"] == [{"id": "000531.SZ", "label": "", "matched": None}]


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
    from app.services.ontology_manager.searchable import searchable_properties

    class Type:
        search_properties = ["city"]
        display_property = "name"
        key_properties = ["id"]

    assert searchable_properties(Type()) == ["city", "name", "id"]


def test_the_clause_names_the_fields_instead_of_the_whole_node():
    from app.services.ontology_manager.search_query import search_clause

    clause, _params = search_clause("深圳", own_props=["name", "city"])

    assert "keys(n)" not in clause
    assert "['name', 'city']" in clause


def test_a_type_with_nothing_searchable_matches_nothing():
    """Better an empty answer than scanning every field by accident."""
    from app.services.ontology_manager.search_query import search_clause

    clause, _params = search_clause("深圳", own_props=[])

    assert "false" in clause


def test_a_single_hop_searches_the_neighbours_own_fields():
    from app.services.ontology_manager.search_query import search_clause

    clause, _params = search_clause(
        "深圳",
        own_props=["name"],
        link_info={"allocates": ("REL", "out")},
        linked_props={"allocates": ["name", "city"]},
    )

    assert "['name', 'city']" in clause


def test_the_best_match_is_the_one_named_after_what_was_typed():
    """`党` must put 「党的二十届…」 first, not whichever row the graph returned first."""
    from app.services.ontology_manager.object_search import rank_value

    rows = [
        {"name": "民主党赢下得州州长"},
        {"name": "党的二十届五中全会"},
        {"name": "美国中期选举民主党超预期横扫"},
    ]

    ordered = sorted(rows, key=lambda row: rank_value(row, "name", "党"))

    assert [row["name"] for row in ordered][0] == "党的二十届五中全会"


def test_a_sample_says_which_field_matched_and_whether_the_count_is_capped():
    from app.services.ontology_manager.object_search import COUNT_CEILING, shape_type_result

    item = shape_type_result(
        object_type_id="ot-1",
        name="Distributor",
        api_name="Distributor",
        total=COUNT_CEILING + 1,
        rows=[{"id": "d1", "name": "广州华远机电", "city": "深圳"}],
        key_properties=["id"],
        display_property="name",
        encode=lambda values: str(values[0]),
        text="深圳",
        search_props=["city", "name", "id"],
        per_type=3,
    )

    assert item["capped"] is True
    assert item["sample"][0]["matched"] == "city"


def test_every_or_ed_word_is_tried_when_naming_the_field():
    """`党 选举`: a row that only holds 党 must still say `name`."""
    from app.services.ontology_manager.object_search import matched_field

    assert matched_field({"name": "党的二十届五中全会"}, ["name"], "党 选举") == "name"


def test_a_cut_value_list_says_it_was_cut_and_nothing_more():
    """The chart reports `truncated`; it does not claim to know how many distinct values exist.

    Knowing that would mean a second scan (`count(DISTINCT value)`) or collecting the whole list — and its aggregation
    state is O(distinct) in either case. "20 distinct values" beside "82 objects" came from presenting the fetched count
    as the total; the honest answer is a bounded page plus "there is more".
    """
    from app.services.ontology_manager.object_neo4j_store import _chart_result

    result = _chart_result(
        "name", [{"value": "a", "count": 1}], truncated=True, chronological=False
    )

    assert result["truncated"] is True
    assert "distinct_values" not in result
