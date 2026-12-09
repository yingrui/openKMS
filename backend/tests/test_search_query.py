"""Search text as a grammar: the AST it parses to, the Cypher it compiles to, and what it refuses."""

from __future__ import annotations

import pytest

from app.services.ontology_manager.search_query import (
    And,
    SearchSyntaxError,
    Term,
    parse_search,
    search_clause,
)


def shape(node) -> object:
    """The AST as plain tuples, so an assertion reads like the query."""
    if node is None:
        return None
    if isinstance(node, Term):
        return node.text
    kind = "AND" if isinstance(node, And) else "OR"
    return (kind, tuple(shape(child) for child in node.nodes))


def test_words_are_or_ed_by_default():
    assert shape(parse_search("yellow cab").expression) == ("OR", ("yellow", "cab"))


def test_quotes_make_one_phrase():
    assert shape(parse_search('"yellow cab"').expression) == "yellow cab"


def test_and_binds_tighter_than_or():
    assert shape(parse_search("a AND b OR c").expression) == ("OR", (("AND", ("a", "b")), "c"))


def test_parentheses_decide_the_grouping():
    assert shape(parse_search("(a OR b) AND c").expression) == ("AND", (("OR", ("a", "b")), "c"))


def test_a_negation_excludes_from_the_whole_query():
    """`突破 OR 规划 NOT CPI` = `(突破 OR 规划) AND NOT CPI`.

    Both other readings were observed: as a third OR branch it returned everything that does not mention CPI (114 of
    115 — adding an exclusion *increased* the result set); as a constraint on the last clause only, a 突破 row that
    mentions CPI survived.
    """
    parsed = parse_search("突破 OR 规划 NOT CPI")

    assert shape(parsed.expression) == ("OR", ("突破", "规划"))
    assert [shape(node) for node in parsed.excluded] == ["CPI"]


def test_a_negation_on_its_own_is_a_pure_negative_query():
    parsed = parse_search("NOT brooklyn")

    assert parsed.expression is None
    assert [shape(node) for node in parsed.excluded] == ["brooklyn"]


def test_a_parenthesised_negation_excludes_a_whole_expression():
    """The documented example: `NOT (Manhattan OR Brooklyn)`."""
    parsed = parse_search("NOT (Manhattan OR Brooklyn)")

    assert [shape(node) for node in parsed.excluded] == [("OR", ("Manhattan", "Brooklyn"))]


def test_a_documented_compound_expression():
    parsed = parse_search('("yellow cab" OR "green cab") AND (NOT Manhattan)')

    # `(NOT Manhattan)` contributes nothing positive, so the AND collapses: the exclusion is global.
    assert shape(parsed.expression) == ("OR", ("yellow cab", "green cab"))
    assert [shape(node) for node in parsed.excluded] == ["Manhattan"]


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("a AND", "AND at the end"),
        ("OR a", "OR needs a term"),
        ("a AND OR b", "OR needs a term"),
        ("(a OR b", "unclosed '('"),
        ("a)", "unexpected ')'"),
        ("()", "empty parentheses"),
        ('a "b', "unclosed quote"),
        ("NOT", "NOT must be followed by a term"),
    ],
)
def test_a_broken_query_says_what_is_wrong_and_where(text, message):
    with pytest.raises(SearchSyntaxError) as error:
        parse_search(text)

    assert message in str(error.value)
    assert "character" in str(error.value)


def test_the_clause_names_one_parameter_per_term():
    clause, params = search_clause("yellow cab")

    assert "CONTAINS $s_0" in clause and "CONTAINS $s_1" in clause
    assert params == {"s_0": "yellow", "s_1": "cab"}


def test_empty_text_is_no_predicate():
    assert search_clause("   ") == ("", {})


def test_exclusions_are_compiled_outside_the_or():
    clause, _params = search_clause("突破 OR 规划 NOT CPI")

    assert ") AND (NOT (" in clause, clause
    assert clause.startswith("((")


def test_a_pure_negative_query_is_one_not():
    clause, _params = search_clause("NOT CPI")

    assert clause.startswith("(NOT (")
    assert " OR " not in clause


def test_a_term_also_matches_one_hop_away():
    """A line's only text is a uuid; the reader searches for the distributor's name."""
    clause, params = search_clause("深圳", link_info={"lineOfDistributor": ("lineOfDistributor", "out")})

    assert "EXISTS { MATCH (n)-[:lineOfDistributor]->(m)" in clause
    assert params == {"s_0": "深圳"}


def test_an_inbound_link_is_followed_inward():
    clause, _ = search_clause("华东", link_info={"allocates": ("allocates", "in")})

    assert "MATCH (n)<-[:allocates]-(m)" in clause


def test_full_width_punctuation_from_a_chinese_ime_is_understood():
    """A reader typing 括号 or 引号 means the same query; a silent "no results" is the worst answer."""
    assert shape(parse_search("（a OR b）").expression) == ("OR", ("a", "b"))
    assert shape(parse_search("“yellow cab”").expression) == "yellow cab"


def test_a_trailing_star_means_starts_with():
    """`东*` matches values that begin with it, where `东` also matches 华东 and 山东."""
    parsed = parse_search("东*")

    assert parsed.expression == Term(text="东", prefix=True)
    clause, params = search_clause("东*", own_props=["region"])
    assert "STARTS WITH" in clause
    assert "CONTAINS" not in clause
    assert list(params.values()) == ["东"]


def test_a_star_inside_quotes_is_a_literal_character():
    """The wildcard is syntax, not punctuation: a phrase containing an asterisk is findable as itself."""
    parsed = parse_search('"a*b"')

    assert parsed.expression == Term(text="a*b", prefix=False)


def test_a_star_alone_is_not_a_query():
    with pytest.raises(SearchSyntaxError) as error:
        parse_search("*")
    assert "word before it" in str(error.value)


def test_a_prefix_term_also_reaches_one_hop_away():
    """The wildcard is about the value, not about which side of the link it lives on."""
    clause, _ = search_clause(
        "深*",
        link_info={"distributors": ("SUPPLIES", "out")},
        own_props=["name"],
        linked_props={"distributors": ["city"]},
    )

    assert clause.count("STARTS WITH") == 2
