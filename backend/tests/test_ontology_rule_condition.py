"""Compiling a rule condition to Cypher: what is allowed, and what is refused.

The point of these tests is the *refusal* half. A rule author writes JSON in a form, so the compiler
is the only thing standing between that JSON and a query string: every name that becomes Cypher text
must pass a pattern, and every value must travel as a parameter.
"""

from __future__ import annotations

import pytest

from app.services.ontology_rules.condition import (
    ConditionError,
    LinkMeta,
    compile_condition,
    describe,
)

LINKS = {
    "投保": LinkMeta(rel_type="投保", target_label="Policy", target_id_field="policy_no"),
    "insures": LinkMeta(rel_type="insures", target_label="Policy", target_id_field="policy_no"),
}


def _cond(*conditions: dict, match: str = "all") -> dict:
    return {"match": match, "conditions": list(conditions)}


def test_field_comparison_becomes_a_parameter_not_text():
    compiled = compile_condition(
        _cond({"kind": "field", "field": "客户等级", "op": "=", "value": "VIP"}), LINKS
    )
    assert compiled.where == "(n.`客户等级` = $p0)"
    assert compiled.params == {"p0": "VIP"}
    assert compiled.reads == ("客户等级",)
    assert compiled.hops == ()


def test_aggregate_counts_one_hop_with_a_filter_on_the_far_end():
    compiled = compile_condition(
        _cond(
            {
                "kind": "aggregate",
                "link": "投保",
                "where": {"field": "状态", "op": "=", "value": "在售"},
                "agg": "count",
                "op": ">=",
                "value": 3,
            }
        ),
        LINKS,
    )
    # The filter lives inside the pattern comprehension, so "valid policies" is a where clause rather
    # than a property someone had to derive first.
    assert "[(n)-[:`投保`]->(m:`Policy`) WHERE m.`状态` = $p0 | m]" in compiled.where
    assert "size(" in compiled.where
    assert ">= $p1" in compiled.where
    assert compiled.params == {"p0": "在售", "p1": 3}
    assert compiled.hops[0]["label"] == "`Policy`"
    assert compiled.hops[0]["filter"] == "WHERE m.`状态` = $p0"


def test_sum_treats_a_missing_value_as_zero_rather_than_unknown():
    compiled = compile_condition(
        _cond(
            {
                "kind": "aggregate",
                "link": "投保",
                "agg": "sum",
                "field": "年保费",
                "op": ">=",
                "value": 50000,
            }
        ),
        LINKS,
    )
    assert "reduce(total = 0.0" in compiled.where
    assert "coalesce(toFloat(v), 0.0)" in compiled.where
    assert compiled.where.endswith(">= $p0)")


def test_two_aggregates_in_one_rule_are_both_compiled():
    # The case that broke the first draft of the design: `all: [...]` held property comparisons only,
    # so "valid policies >= 3 AND premium sum >= 50000" could not be written down.
    compiled = compile_condition(
        _cond(
            {"kind": "aggregate", "link": "投保", "agg": "count", "op": ">=", "value": 3},
            {"kind": "aggregate", "link": "投保", "agg": "sum", "field": "年保费", "op": ">=", "value": 50000},
        ),
        LINKS,
    )
    assert compiled.where.count("size(") == 1
    assert "reduce(" in compiled.where
    assert " AND " in compiled.where
    assert set(compiled.params.values()) == {3, 50000}


def test_exists_reports_the_hop_it_walked():
    compiled = compile_condition(_cond({"kind": "exists", "link": "insures"}), LINKS)
    assert compiled.where == "(size([(n)-[:`insures`]->(m:`Policy`) | m]) > 0)"
    assert compiled.provenance == ("[(n)-[:`insures`]->(m:`Policy`) | toString(m.`policy_no`)]",)


def test_match_any_joins_with_or():
    compiled = compile_condition(
        _cond(
            {"kind": "field", "field": "a", "op": "=", "value": 1},
            {"kind": "field", "field": "b", "op": "=", "value": 2},
            match="any",
        ),
        LINKS,
    )
    assert " OR " in compiled.where


def test_relative_dates_are_resolved_to_a_concrete_day():
    compiled = compile_condition(
        _cond({"kind": "field", "field": "到期日", "op": ">", "value": "today"}), LINKS
    )
    assert compiled.params["p0"] != "today"
    assert len(compiled.params["p0"]) == 10  # ISO date


@pytest.mark.parametrize(
    "condition, message",
    [
        ({"match": "all", "conditions": []}, "at least one"),
        ({"conditions": [{"kind": "field", "field": "a", "op": "=", "value": 1}], "extra": 1}, "does not take"),
        (_cond({"kind": "weird"}), "kind must be one of"),
        (_cond({"kind": "field", "field": "a", "op": "~", "value": 1}), "operator must be"),
        # A name that would break out of the backticks is the injection this compiler exists to stop.
        (_cond({"kind": "field", "field": "a`] MATCH (x) //", "op": "=", "value": 1}), "property name"),
        (_cond({"kind": "aggregate", "link": "nope", "agg": "count", "op": ">=", "value": 1}), "unknown link"),
        (_cond({"kind": "aggregate", "link": "投保", "agg": "avg", "field": "x", "op": ">", "value": 1}), "aggregate must be"),
        (_cond({"kind": "aggregate", "link": "投保", "agg": "count", "field": "x", "op": ">", "value": 1}), "count does not take"),
        (_cond({"kind": "exists", "link": "投保", "direction": "in"}), "outbound"),
        (_cond({"kind": "aggregate", "link": "投保", "agg": "count", "op": ">", "value": 1, "where": [{"field": "a", "op": "=", "value": 1}, {"field": "b", "op": "=", "value": 2}]}), "one comparison"),
    ],
)
def test_shapes_outside_the_contract_are_refused(condition, message):
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(condition, LINKS)
    assert message in str(excinfo.value)


def test_describe_says_the_comparisons_out_loud():
    assert describe(
        _cond(
            {"kind": "aggregate", "link": "投保", "agg": "count", "op": ">=", "value": 3},
            {"kind": "field", "field": "客户等级", "op": "=", "value": "VIP"},
        )
    ) == ("投保 count >= 3", "客户等级 = VIP")


def test_outcomes_keep_their_order_and_get_their_own_parameter_prefix():
    from app.services.ontology_rules.condition import compile_outcomes

    compiled = compile_outcomes(
        [
            {"when": _cond({"kind": "field", "field": "a", "op": ">=", "value": 3}), "value": "large"},
            {"when": _cond({"kind": "field", "field": "a", "op": ">=", "value": 1}), "value": "small"},
        ],
        LINKS,
    )
    # Order is the meaning ("first match wins"), so the list keeps it and the parameters cannot collide.
    assert [outcome.value for outcome in compiled] == ["large", "small"]
    assert compiled[0].compiled.params == {"o0_0": 3}
    assert compiled[1].compiled.params == {"o1_0": 1}


def test_a_outcome_without_a_value_is_refused():
    from app.services.ontology_rules.condition import compile_outcomes

    with pytest.raises(ConditionError) as excinfo:
        compile_outcomes([{"when": _cond({"kind": "exists", "link": "投保"}), "value": "  "}], LINKS)
    assert "non-empty value" in str(excinfo.value)
    with pytest.raises(ConditionError) as excinfo:
        compile_outcomes([], LINKS)
    assert "at least one outcome" in str(excinfo.value)


# --- multi-hop (`path`) -------------------------------------------------------------------------------

PATH_LINKS = {
    "ofPortfolio": LinkMeta("ofPortfolio", "Portfolio", "id", "t1", "t2", False),
    "holdsStock": LinkMeta("holdsStock", "Stock", "id", "t2", "t3", False),
    "supplies": LinkMeta("supplies", "Supplier", "id", "t9", "t9", True),
    "manages": LinkMeta("manages", "Employee", "id", "t9", "t9", False),
}


def test_two_hops_compile_to_one_pattern():
    compiled = compile_condition(
        _cond(
            {
                "kind": "path",
                "hops": [{"link": "ofPortfolio"}, {"link": "holdsStock"}],
                "agg": "count",
                "op": ">=",
                "value": 2,
            }
        ),
        PATH_LINKS,
    )
    assert "[(n)-[:`ofPortfolio`]->(h0:`Portfolio`)-[:`holdsStock`]->(h1:`Stock`) | h1]" in compiled.where
    assert compiled.where.startswith("(size(")  # counting the chain end, not comparing a list
    assert compiled.provenance[0].endswith("| toString(h1.`id`)]")


def test_the_far_end_of_a_chain_takes_the_filter():
    compiled = compile_condition(
        _cond(
            {
                "kind": "path",
                "hops": [
                    {"link": "ofPortfolio"},
                    {"link": "holdsStock", "where": {"field": "status", "op": "=", "value": "open"}},
                ],
                "agg": "count",
                "op": ">=",
                "value": 1,
            }
        ),
        PATH_LINKS,
    )
    assert "WHERE (h1.`status` = $p0)" in compiled.where


def test_a_chain_that_does_not_connect_is_refused():
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "path", "hops": [{"link": "ofPortfolio"}, {"link": "supplies"}], "agg": "count", "op": ">=", "value": 1}),
            PATH_LINKS,
        )
    assert "different type" in str(excinfo.value)


def test_repeating_a_relation_needs_it_declared_composable():
    # "A supplies B supplies C" is a reading of the model, so it requires the declaration. `manages manages`
    # without it is a guess.
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "path", "hops": [{"link": "manages"}, {"link": "manages"}], "agg": "count", "op": ">=", "value": 1}),
            PATH_LINKS,
        )
    assert "composable" in str(excinfo.value)
    compiled = compile_condition(
        _cond({"kind": "path", "hops": [{"link": "supplies"}, {"link": "supplies"}], "agg": "count", "op": ">=", "value": 1}),
        PATH_LINKS,
    )
    assert "-[:`supplies`]->(h0:`Supplier`)-[:`supplies`]->(h1:`Supplier`)" in compiled.where


def test_a_path_refuses_five_links():
    links = {"a": LinkMeta("a", "T1", "id", None, None, False)}
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "path", "hops": [{"link": "a"}] * 5, "agg": "count", "op": ">=", "value": 1}), links
        )
    assert "1 to 4 hops" in str(excinfo.value)


def test_a_variable_length_walk_needs_the_relation_declared_composable():
    compiled = compile_condition(
        _cond({"kind": "traverse", "link": "supplies", "maxHops": 3, "agg": "count", "op": ">=", "value": 1}),
        PATH_LINKS,
    )
    assert "[(n)-[:`supplies`*1..3]->(m:`Supplier`) | m]" in compiled.where
    assert compiled.where.startswith("(size(")
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "traverse", "link": "manages", "maxHops": 2}), PATH_LINKS
        )
    assert "declared composable" in str(excinfo.value)


def test_a_variable_length_walk_is_capped_and_filters_the_far_end():
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "traverse", "link": "supplies", "maxHops": 9}), PATH_LINKS
        )
    assert "maxHops must be 1 to 3" in str(excinfo.value)
    compiled = compile_condition(
        _cond(
            {
                "kind": "traverse",
                "link": "supplies",
                "maxHops": 2,
                "where": {"field": "tier", "op": "=", "value": 1},
                "agg": "count",
                "op": ">=",
                "value": 1,
            }
        ),
        PATH_LINKS,
    )
    assert "WHERE m.`tier` = $p0" in compiled.where


def test_an_explicit_chain_may_be_four_links():
    links = {
        "a": LinkMeta("a", "T1", "id", "t0", "t1", False),
        "b": LinkMeta("b", "T2", "id", "t1", "t2", False),
        "c": LinkMeta("c", "T3", "id", "t2", "t3", False),
        "d": LinkMeta("d", "T4", "id", "t3", "t4", False),
    }
    compiled = compile_condition(
        _cond({"kind": "path", "hops": [{"link": "a"}, {"link": "b"}, {"link": "c"}, {"link": "d"}], "agg": "count", "op": ">=", "value": 1}), links
    )
    assert "-[:`d`]->(h3:`T4`)" in compiled.where
    with pytest.raises(ConditionError) as excinfo:
        compile_condition(
            _cond({"kind": "path", "hops": [{"link": "a"}, {"link": "b"}, {"link": "c"}, {"link": "d"}, {"link": "a"}], "agg": "count", "op": ">=", "value": 1}),
            links,
        )
    assert "1 to 4 hops" in str(excinfo.value)


def test_every_hop_of_a_chain_may_carry_its_own_filter():
    # A search-around filters at each step, not only at the far end: "whose portfolio is active, holding an
    # open stock" — one WHERE inside one pattern comprehension, each predicate over its own hop's node.
    compiled = compile_condition(
        _cond(
            {
                "kind": "path",
                "hops": [
                    {"link": "ofPortfolio", "where": {"field": "status", "op": "=", "value": "active"}},
                    {"link": "holdsStock", "where": {"field": "status", "op": "=", "value": "open"}},
                ],
                "agg": "count",
                "op": ">=",
                "value": 1,
            }
        ),
        PATH_LINKS,
    )
    assert "(h0.`status` = $p0)" in compiled.where
    assert "(h1.`status` = $p1)" in compiled.where
    assert compiled.params == {"p0": "active", "p1": "open", "p2": 1}


def test_a_hop_without_a_filter_still_compiles():
    compiled = compile_condition(
        _cond(
            {
                "kind": "path",
                "hops": [{"link": "ofPortfolio"}, {"link": "holdsStock"}],
                "agg": "count",
                "op": ">=",
                "value": 1,
            }
        ),
        PATH_LINKS,
    )
    assert " WHERE " not in compiled.where
