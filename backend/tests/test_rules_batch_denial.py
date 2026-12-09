"""A batch of rules must survive one rule the caller may not read.

`evaluate_rules_for_subject` composes every active rule in one call. Two of its gates live deeper
in the pipeline and deny with `HTTPException` — model sharing (403 `MODEL_FORBIDDEN`) and the data
resource grant (400/403 from `resolve_catalog_scope`). Letting one of those escape turned a report
into an error: the caller asked "which of my metrics are off", and got a single 403 instead of the
answers for every rule they *can* read.

The contract asserted here is negative and specific: the denied rule is `unknown` with a reason,
and the rules after it in the batch still produce their results.
"""
import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services.identity.acl.caller import Caller
from app.services.data.catalog.rules import evaluator as ev


class _Rows:
    def __init__(self, rows):
        self._rows = rows

    def scalars(self):
        return self

    def all(self):
        return self._rows


class _Session:
    """Returns the two rules the batch iterates; nothing else is reached in these tests."""

    def __init__(self, rules):
        self._rules = rules

    async def execute(self, _query):
        return _Rows(self._rules)


def _rule(rule_id: str, metric_id: str):
    return SimpleNamespace(
        id=rule_id,
        slug=rule_id,
        name=rule_id,
        metric_id=metric_id,
        severity="P1",
        conclusion="",
        suggestion="",
        status="active",
        version=1,
        condition={"left": {"metric": metric_id}, "op": ">", "right": {"value": 1}},
        group_by=None,
    )


@pytest.mark.parametrize(
    "denial",
    [
        # model sharing: the caller may not read the model behind the second rule
        HTTPException(
            status_code=403,
            detail={"code": "MODEL_FORBIDDEN", "message": "no read access"},
        ),
        # data resource grant: the scope resolver could not pick a resource
        HTTPException(
            status_code=403,
            detail={"code": "RESOURCE_FORBIDDEN", "message": "no resource grant"},
        ),
    ],
)
def test_one_denied_rule_does_not_abort_the_batch(monkeypatch, denial):
    first, second, third = (
        _rule("r1", "m-ok"),
        _rule("r2", "m-denied"),
        _rule("r3", "m-ok-too"),
    )
    calls: list[str] = []

    async def fake_evaluate(_db, _request, *, rule, values=None, dry_run=False):
        calls.append(rule.id)
        if rule.id == "r2":
            raise denial
        return [ev.EvalResult(rule_id=rule.id, status="pass", values={"x": 1.0})]

    monkeypatch.setattr(ev, "evaluate_rule", fake_evaluate)

    results = asyncio.run(
        ev.evaluate_rules_for_subject(
            _Session([first, second, third]), Caller.of({"sub": "u1"}), subject_type="metric"
        )
    )

    assert calls == ["r1", "r2", "r3"], "every rule in the batch is attempted"
    assert [r.rule_id for r in results] == ["r1", "r2", "r3"]
    assert [r.status for r in results] == ["pass", "unknown", "pass"]
    assert results[1].reason == denial.detail["message"]
