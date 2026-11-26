"""Search text as the documentation describes it: OR by default, quotes for a phrase, NOT to exclude."""

from __future__ import annotations

from app.services.ontology.search_query import parse_search, search_clause


def test_words_are_or_ed_by_default():
    assert [t.text for group in parse_search("yellow cab") for t in group] == ["yellow", "cab"]
    assert len(parse_search("yellow cab")) == 2


def test_quotes_make_one_phrase():
    groups = parse_search('"yellow cab"')
    assert len(groups) == 1 and groups[0][0].text == "yellow cab"


def test_and_compounds_two_criteria():
    groups = parse_search("yellow AND cab")
    assert len(groups) == 1 and [t.text for t in groups[0]] == ["yellow", "cab"]


def test_not_excludes_a_criterion():
    groups = parse_search("NOT brooklyn")
    assert groups[0][0].negated is True


def test_the_clause_names_one_parameter_per_term():
    clause, params = search_clause("yellow cab")
    assert "CONTAINS $s_0" in clause and "CONTAINS $s_1" in clause
    assert params == {"s_0": "yellow", "s_1": "cab"}


def test_empty_text_is_no_predicate():
    assert search_clause("   ") == ("", {})


def test_a_term_also_matches_one_hop_away():
    """A line's only text is a uuid; the reader searches for the distributor's name."""
    clause, params = search_clause("深圳", link_info={"lineOfDistributor": ("lineOfDistributor", "out")})
    assert "EXISTS { MATCH (n)-[:lineOfDistributor]->(m)" in clause
    assert params == {"s_0": "深圳"}


def test_an_inbound_link_is_followed_inward():
    clause, _ = search_clause("华东", link_info={"allocates": ("allocates", "in")})
    assert "MATCH (n)<-[:allocates]-(m)" in clause
