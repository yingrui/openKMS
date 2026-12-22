"""Saved Search Around chains (see app/api/search_arounds.validate_chain)."""

from types import SimpleNamespace

import pytest

from app.api.search_arounds import SearchAroundStep, validate_chain

TYPES = {key: SimpleNamespace(id=key) for key in ("t1", "t2", "t3")}
LINKS = {
    "l1": SimpleNamespace(id="l1", source_object_type_id="t1", target_object_type_id="t2"),
    "l2": SimpleNamespace(id="l2", source_object_type_id="t2", target_object_type_id="t3"),
}


def test_a_chain_of_outgoing_steps_lines_up():
    steps = [
        SearchAroundStep(link_type_id="l1", direction="out"),
        SearchAroundStep(link_type_id="l2", direction="out", filters=["qty:gt:5"]),
    ]
    assert validate_chain("t1", steps, TYPES, LINKS) == steps


def test_an_incoming_step_walks_the_other_way():
    steps = [SearchAroundStep(link_type_id="l1", direction="in")]
    assert validate_chain("t2", steps, TYPES, LINKS) == steps


def test_a_step_that_does_not_leave_the_current_type_is_refused():
    steps = [SearchAroundStep(link_type_id="l2", direction="out")]
    with pytest.raises(ValueError, match="does not start from the current type"):
        validate_chain("t1", steps, TYPES, LINKS)


def test_a_chain_cannot_start_in_the_middle():
    steps = [SearchAroundStep(link_type_id="l2", direction="in")]
    with pytest.raises(ValueError):
        validate_chain("t1", steps, TYPES, LINKS)


def test_empty_and_too_long_chains_are_refused():
    with pytest.raises(ValueError, match="at least one step"):
        validate_chain("t1", [], TYPES, LINKS)
    with pytest.raises(ValueError, match="at most 4 steps"):
        validate_chain(
            "t1", [SearchAroundStep(link_type_id="l1") for _ in range(5)], TYPES, LINKS
        )


def test_a_single_key_intersection_is_an_in_list():
    from app.api.object_types import _object_id_clause

    clause, params = _object_id_clause("n1", ["id"], ["a", "b"], "ids1")
    assert clause == "n1.`id` IN $ids1"
    assert params == {"ids1": ["a", "b"]}


def test_a_composite_key_intersection_lists_each_pair():
    from app.api.object_types import _object_id_clause

    clause, params = _object_id_clause(
        "n1", ["portfolio_id", "ts_code"], ["p1|t1", "p2|t2"], "ids1"
    )
    assert clause == (
        "(n1.`portfolio_id` = $ids1_0_0 AND n1.`ts_code` = $ids1_0_1) OR "
        "(n1.`portfolio_id` = $ids1_1_0 AND n1.`ts_code` = $ids1_1_1)"
    )
    assert params["ids1_0_0"] == "p1" and params["ids1_1_1"] == "t2"
