"""What an evaluation decides, without a graph: set, clear, and never touch someone else's value.

The three ways this can go wrong are all here as tests: a rule that only ever adds (so a value that
stops matching survives), a rule that clears a property it did not write, and a rule that wipes the
evidence of a neighbour.

The stored shape is a value plus one JSON string (`tier`, `tier__derived`) — Neo4j cannot hold a map as
a property value, which the first live run proved by failing.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

from app.services.ontology_rules.evaluate import (
    MAX_FROM_IDS,
    plan_writes,
    provenance_key,
)

NOW = datetime(2026, 11, 24, 2, 0, tzinfo=timezone.utc)


def _row(*, hit: bool, current=None, provenance=None, from_ids=("P-001", "P-002", "P-003"), oid="C-001", value="高价值"):
    """`hit` is now the outcome that won: a value, or None when no outcome holds."""
    return {
        "id": oid,
        "identity": {"customer_no": oid},
        "value": value if hit else None,
        "current": current,
        "provenance": provenance,
        "from_ids": list(from_ids),
    }


def _plan(rows):
    return plan_writes(
        rows,
        target_property="tier",
        rule_id="d7",
        version=2,
        now=NOW,
    )


def _written(plan) -> dict:
    return json.loads(plan.sets[0]["provenance"])


def test_a_hit_writes_the_value_and_its_evidence():
    plan = _plan([_row(hit=True)])
    assert plan.entering == ["C-001"]
    assert plan.sets[0]["value"] == "高价值"
    assert _written(plan) == {
        "by": "rule:d7@v2",
        "from": ["P-001", "P-002", "P-003"],
        "at": NOW.isoformat(),
    }
    assert plan.hits == [("C-001", ["P-001", "P-002", "P-003"])]


def test_a_value_that_stops_matching_is_removed_again():
    # The failure this prevents: a rule that only adds, so a customer whose policies lapsed keeps a
    # "high value" label forever.
    mine = json.dumps({"by": "rule:d7@v2", "from": ["P-001"], "at": "2026-11-01T00:00:00Z"})
    plan = _plan([_row(hit=False, current="高价值", provenance=mine)])
    assert plan.leaving == ["C-001"]
    assert plan.sets == []
    # The clear carries only identity: the value and its evidence are removed together.
    assert plan.clears == [{"identity": {"customer_no": "C-001"}, "id": "C-001"}]


def test_another_rule_s_value_is_left_alone():
    other = json.dumps({"by": "rule:zz@v1", "from": ["X"], "at": "2026-11-01T00:00:00Z"})
    plan = _plan([_row(hit=False, current="极高价值", provenance=other)])
    assert plan.clears == []


def test_a_value_without_provenance_is_left_alone():
    # A hand-entered value has no evidence, so nothing proves this rule wrote it.
    plan = _plan([_row(hit=False, current="高价值", provenance=None)])
    assert plan.clears == []
    # … and an unparseable evidence string is treated the same way rather than crashing an evaluation.
    plan = _plan([_row(hit=False, current="高价值", provenance="{not json")])
    assert plan.clears == []


def test_an_untouched_instance_produces_no_write():
    plan = _plan([_row(hit=False, current=None, provenance=None)])
    assert plan.sets == [] and plan.clears == []


def test_the_evidence_list_is_capped():
    many = [f"P-{i:03d}" for i in range(MAX_FROM_IDS + 20)]
    plan = _plan([_row(hit=True, from_ids=many)])
    assert len(_written(plan)["from"]) == MAX_FROM_IDS


def test_the_evidence_property_is_named_after_the_value():
    assert provenance_key("tier") == "tier__derived"


def test_the_write_matches_on_the_identity_object():
    # A row's key lives under `identity`; reading it at the top of the row silently matched nothing for every
    # type whose key is not named `id` — the write reported "40 written" while zero nodes changed.
    from app.services.ontology_rules.evaluate import _match_map

    assert _match_map({"cycle": "x"}) == "`cycle`: row.identity.`cycle`"
    assert _match_map({"a": 1, "b": 2}) == "`a`: row.identity.`a`, `b`: row.identity.`b`"
