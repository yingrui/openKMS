"""Saved explorations: what may be stored, and which layout an exploration opens with."""

from __future__ import annotations

import pytest

from app.services.object_explorer.explorations import (
    ExplorationError,
    effective_layout,
    normalize_layout,
    validate_filters,
    validate_visibility,
)


def test_conditions_accept_the_url_grammar_and_become_dicts():
    assert validate_filters(["region:eq:华东", "@allocatesTo/cycle:eq:2026-W46"]) == [
        {"prop": "region", "op": "eq", "value": "华东"},
        {"prop": "cycle", "op": "eq", "value": "2026-W46", "via": "allocatesTo"},
    ]


def test_conditions_can_be_dicts_too_so_the_api_and_the_url_agree():
    assert validate_filters([{"prop": "status", "op": "in", "value": ["active"]}]) == [
        {"prop": "status", "op": "in", "value": ["active"]}
    ]


def test_a_condition_the_reader_could_not_run_is_refused_here():
    with pytest.raises(ExplorationError):
        validate_filters(["region:like:华东"])
    with pytest.raises(ExplorationError):
        validate_filters([{"op": "eq", "value": "x"}])


def test_layout_carries_charts_columns_and_sorts():
    layout = normalize_layout(
        {
            "charts": [{"prop": "region"}, "rating"],
            "columns": ["distributor_id"],
            "sorts": [{"prop": "exposure", "desc": True}],
            # A queue is opened to work through rows; a decision board to read distributions.
            "perspective": "results",
        }
    )
    assert layout == {
        "charts": [{"prop": "region"}, {"prop": "rating"}],
        "columns": ["distributor_id"],
        "sorts": [{"prop": "exposure", "desc": True}],
        "perspective": "results",
    }


def test_column_widths_frozen_columns_and_wrapping_are_part_of_the_layout():
    layout = normalize_layout({"widths": {"region": 220}, "frozen": 2, "wrap": True})
    assert layout == {"widths": {"region": 220}, "frozen": 2, "wrap": True}
    with pytest.raises(ExplorationError):
        normalize_layout({"wrap": "yes"})
    for bad in ({"widths": {"region": 10}}, {"widths": {"region": "220"}}, {"widths": []}, {"frozen": -1}):
        with pytest.raises(ExplorationError):
            normalize_layout(bad)


def test_a_perspective_we_do_not_render_is_a_400():
    with pytest.raises(ExplorationError):
        normalize_layout({"perspective": "table"})


def test_an_unknown_layout_key_or_perspective_is_a_400_not_a_silent_drop():
    with pytest.raises(ExplorationError):
        normalize_layout({"charts": [], "colour": "red"})
    with pytest.raises(ExplorationError):
        normalize_layout({"perspective": "graph"})


def test_visibility_is_one_of_two_words():
    assert validate_visibility(None) == "private"
    assert validate_visibility("shared") == "shared"
    with pytest.raises(ExplorationError):
        validate_visibility("public")


class _Row:
    def __init__(self, owner_sub: str, layout: dict):
        self.owner_sub = owner_sub
        self.layout = layout


class _Session:
    def __init__(self, rows):
        self._rows = rows

    async def execute(self, _query):
        rows = self._rows

        class _Result:
            def scalars(self):
                return self

            def all(self):
                return rows

        return _Result()


def test_a_personal_layout_wins_over_the_global_one():
    import asyncio

    session = _Session([_Row("", {"charts": [{"prop": "global"}]}), _Row("u1", {"charts": [{"prop": "mine"}]})])
    layout, source = asyncio.run(effective_layout(session, "t1", "u1"))
    assert source == "personal"
    assert layout == {"charts": [{"prop": "mine"}]}

    layout, source = asyncio.run(effective_layout(session, "t1", "someone-else"))
    assert source == "global"
    assert layout == {"charts": [{"prop": "global"}]}


def test_without_any_layout_the_caller_falls_back_to_the_type_itself():
    import asyncio

    layout, source = asyncio.run(effective_layout(_Session([]), "t1", "u1"))
    assert (layout, source) == ({}, "builtin")


def test_a_chart_can_carry_a_metric_and_a_split():
    layout = normalize_layout(
        {
            "charts": [
                {"prop": "region"},
                {"prop": "region", "split": "tier"},
                {"prop": "region", "metric": "avg", "measure": "lead_time_weeks"},
            ]
        }
    )
    assert layout["charts"] == [
        {"prop": "region"},
        {"prop": "region", "split": "tier"},
        {"prop": "region", "metric": "avg", "measure": "lead_time_weeks"},
    ]


def test_a_metric_without_a_measure_is_refused_not_ignored():
    with pytest.raises(ExplorationError):
        normalize_layout({"charts": [{"prop": "region", "metric": "avg"}]})
    with pytest.raises(ExplorationError):
        normalize_layout({"charts": [{"prop": "region", "metric": "median", "measure": "x"}]})


def test_the_results_columns_are_part_of_the_layout():
    layout = normalize_layout({"columns": ["region", " tier "], "charts": [{"prop": "region"}]})
    assert layout["columns"] == ["region", "tier"]
    with pytest.raises(ExplorationError):
        normalize_layout({"columns": "region"})
    with pytest.raises(ExplorationError):
        normalize_layout({"columns": [""]})


def test_a_layout_saved_as_a_list_of_tables_opens_with_its_first_one():
    """Old rows keep working; the next save writes `columns`, so there is never a second source of truth."""
    layout = normalize_layout({"tables": [["region", "tier"], ["id"]]})
    assert layout == {"columns": ["region", "tier"]}
    with pytest.raises(ExplorationError):
        normalize_layout({"tables": []})


def test_a_histogram_chart_can_choose_its_interval_count():
    layout = normalize_layout({"charts": [{"prop": "fill_rate", "buckets": 12}]})
    assert layout["charts"] == [{"prop": "fill_rate", "buckets": 12}]
    with pytest.raises(ExplorationError):
        normalize_layout({"charts": [{"prop": "x", "buckets": 1}]})
    with pytest.raises(ExplorationError):
        normalize_layout({"charts": [{"prop": "x", "buckets": "many"}]})


def test_a_chart_keeps_how_it_is_drawn_not_only_what_it_asks():
    """A saved pie that reopening draws as bars is not the exploration the reader saved.

    Only `prop`/`metric`/`measure`/`split`/`buckets` used to survive a save, so the shape, the width, the sort
    direction and the in-chart keyword were silently dropped — the same class of bug as a setting that lives only in
    the URL.
    """
    layout = normalize_layout(
        {
            "charts": [
                {
                    "prop": "tier",
                    "metric": "sum",
                    "measure": "allocated_qty",
                    "split": "region",
                    "kind": "table",
                    "span": 2,
                    "order": "value-asc",
                    "valueQuery": "华",
                }
            ]
        }
    )

    assert layout["charts"][0] == {
        "prop": "tier",
        "metric": "sum",
        "measure": "allocated_qty",
        "split": "region",
        "kind": "table",
        "span": 2,
        "order": "value-asc",
        "valueQuery": "华",
    }
    for bad in ({"prop": "tier", "kind": "donut"}, {"prop": "tier", "span": 3}, {"prop": "tier", "order": "size"}):
        with pytest.raises(ExplorationError):
            normalize_layout({"charts": [bad]})
