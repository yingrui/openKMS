"""The Cypher these store functions build, checked without a graph.

A missing `)` produced `Invalid input '-': expected ')' or 'WHERE'` from Neo4j at request time — the unit tests around it
never noticed, because they test the *shape of the answer*, not the query. These run the real functions against a fake
driver and look at the statement they hand it.
"""

from __future__ import annotations

from typing import Any

from app.services.ontology_manager.object_neo4j_store import (
    clear_exclusive_flag,
    links_between_objects,
    neighbours_of_object,
    walk_objects,
)


class FakeResult:
    def __init__(self, records: list[dict[str, Any]]) -> None:
        self._records = records

    def __iter__(self):
        return iter(self._records)

    def single(self):
        return self._records[0] if self._records else None


class FakeSession:
    def __init__(
        self,
        records: list[dict[str, Any]],
        responses: list[list[dict[str, Any]]] | None = None,
    ) -> None:
        self.records = records
        self.responses = responses
        self.calls: list[tuple[str, dict[str, Any]]] = []

    def __enter__(self) -> "FakeSession":
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def run(self, cypher: str, **params: Any) -> FakeResult:
        self.calls.append((cypher, params))
        if self.responses:
            index = min(len(self.calls) - 1, len(self.responses) - 1)
            return FakeResult(self.responses[index])
        return FakeResult(self.records)


class FakeDriver:
    def __init__(
        self,
        records: list[dict[str, Any]] | None = None,
        responses: list[list[dict[str, Any]]] | None = None,
    ) -> None:
        self.inner = FakeSession(records or [], responses)

    def session(self) -> FakeSession:
        return self.inner


def _balanced(cypher: str) -> bool:
    depth = 0
    for char in cypher:
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
            if depth < 0:
                return False
    return depth == 0


def test_a_neighbour_query_closes_its_node_pattern():
    """`MATCH (n:Label {`id`: $k0}` with no `)` is what broke this in production."""
    driver = FakeDriver(
        responses=[[{"m": {"id": "d1", "name": "广州恒昌商贸"}}], [{"c": 7}]]
    )

    found = neighbours_of_object(
        driver, "AllocLine", ["id"], ["l1"], {("LINE_OF_DISTRIBUTOR", "out", "Distributor"): 3}
    )

    cypher, params = driver.inner.calls[0]
    assert _balanced(cypher), cypher
    assert "MATCH (n:AllocLine {`id`: $k0})" in cypher
    assert "SKIP $offset LIMIT $limit" in cypher
    assert params["k0"] == "l1"
    assert params["offset"] == 0
    # One more than shown, so the caller can say "and more" without counting.
    assert params["limit"] == 4
    rows, total = found[("LINE_OF_DISTRIBUTOR", "out", "Distributor")]
    assert rows == [{"id": "d1", "name": "广州恒昌商贸"}]
    assert total == 7
    assert "count(m)" in driver.inner.calls[1][0]


def test_a_neighbour_query_points_the_arrow_the_way_the_link_does():
    driver = FakeDriver([])

    neighbours_of_object(driver, "Stock", ["id"], ["s1"], {("OF_PORTFOLIO", "in", "Portfolio"): 2})

    cypher, _params = driver.inner.calls[0]
    assert "<-[:OF_PORTFOLIO]-(m:Portfolio)" in cypher


def test_clearing_an_exclusive_flag_leaves_the_object_it_is_setting_alone():
    driver = FakeDriver([{"cleared": 2}])

    cleared = clear_exclusive_flag(
        driver, "AllocationScenario", ["id"], ["sc-1"], "is_selected", {"cycle": "2026-W46"}
    )

    cypher, params = driver.inner.calls[0]
    assert _balanced(cypher), cypher
    assert "SET n.`is_selected` = false" in cypher
    # The object being set must not be caught by its own clear.
    assert "NOT (n.`id` = $k0)" in cypher
    assert "n.`cycle` = $w0" in cypher
    assert params == {"k0": "sc-1", "w0": "2026-W46"}
    assert cleared == 2


def test_a_links_between_query_narrows_both_ends_and_keeps_exact_pairs():
    driver = FakeDriver(
        [
            {"a": {"id": "a1"}, "b": {"id": "b1"}},
            {"a": {"id": "a1"}, "b": {"id": "b2"}},
        ]
    )

    pairs = links_between_objects(
        driver, "R", "A", ["id"], [("a1",)], "B", ["id"], [("b1",)]
    )

    cypher, params = driver.inner.calls[0]
    assert "MATCH (a:A)-[:R]->(b:B)" in cypher
    assert "a.`id` IN $a0" in cypher and "b.`id` IN $b0" in cypher
    assert params == {"a0": ["a1"], "b0": ["b1"]}
    # b2 shares the `b` column value list only if the WHERE is coarse; the python filter enforces the pair.
    assert pairs == [(("a1",), ("b1",))]


def test_a_neighbour_query_can_filter_the_neighbours():
    driver = FakeDriver(responses=[[], [{"c": 0}]])

    neighbours_of_object(
        driver,
        "Cycle",
        ["cycle"],
        ["2026-W46"],
        {("forecastCycle", "in", "WeeklyForecast"): 3},
        where="WHERE toString(m.`week`) = $f_0",
        where_params={"f_0": "2026-W46"},
    )

    page_cypher, page_params = driver.inner.calls[0]
    assert "WHERE toString(m.`week`) = $f_0" in page_cypher
    assert page_params["f_0"] == "2026-W46"
    assert "count(m)" in driver.inner.calls[1][0]
    assert "WHERE toString(m.`week`) = $f_0" in driver.inner.calls[1][0]


def test_a_walk_chains_the_steps_into_one_pattern_with_per_step_filters():
    driver = FakeDriver(responses=[[{"c1": 2, "c2": 3}], []])

    counts, rows = walk_objects(
        driver,
        "Cycle",
        ["cycle"],
        ["2026-W46"],
        [
            {
                "rel_type": "forecastCycle",
                "direction": "in",
                "label": "WeeklyForecast",
                "where": "toFloat(toString(n1.`qty`)) > toFloat($f1_0)",
                "params": {"f1_0": "5"},
            },
            {
                "rel_type": "forecastProduct",
                "direction": "out",
                "label": "Product",
                "where": "",
                "params": {},
            },
        ],
    )

    cypher, params = driver.inner.calls[0]
    assert (
        "(n0:Cycle {`cycle`: $k0})<-[r1:forecastCycle]-(n1:WeeklyForecast)"
        "-[r2:forecastProduct]->(n2:Product)" in cypher
    )
    assert "WHERE toFloat(toString(n1.`qty`)) > toFloat($f1_0)" in cypher
    assert "count(DISTINCT n1) AS c1, count(DISTINCT n2) AS c2" in cypher
    assert params["k0"] == "2026-W46" and params["f1_0"] == "5"
    assert counts == [2, 3]
    assert rows == []
