"""A path's hops each carry their own filter: `links: [...]` becomes `hops: [{link, where?}]`.

Revision ID: ort7pathhops
Revises: ort6nostatus
Create Date: 2026-12-14

`where` on the clause filtered only the far end. A search-around filters at every step — "a transaction whose
portfolio is active, holding a stock whose status is open" — so a hop is now `{link, where?}` and the old
single `where` moves onto the last hop. Stored rules are rewritten in place.
"""

from __future__ import annotations

import json
from typing import Any, Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "ort7pathhops"
down_revision: Union[str, Sequence[str], None] = "ort6nostatus"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _convert(clause: Any) -> Any:
    if not isinstance(clause, dict) or clause.get("kind") != "path":
        return clause
    if "links" not in clause:
        return clause
    links = clause.pop("links") or []
    where = clause.pop("where", None)
    hops = [{"link": name} for name in links]
    if where is not None and hops:
        hops[-1]["where"] = where
    clause["hops"] = hops
    return clause


def _walk(condition: Any) -> Any:
    if not isinstance(condition, dict):
        return condition
    for clause in condition.get("conditions") or []:
        _convert(clause)
    return condition


def upgrade() -> None:
    bind = op.get_bind()
    if "ontology_rules" not in sa.inspect(bind).get_table_names():
        return
    rows = bind.execute(sa.text("SELECT id, condition, outcomes FROM ontology_rules")).fetchall()
    for rule_id, condition, outcomes in rows:
        new_condition = _walk(condition) if condition else condition
        new_outcomes = outcomes
        if outcomes:
            new_outcomes = []
            for outcome in outcomes:
                copy = dict(outcome)
                copy["when"] = _walk(copy.get("when"))
                new_outcomes.append(copy)
        bind.execute(
            sa.text(
                "UPDATE ontology_rules SET condition = CAST(:c AS jsonb), outcomes = CAST(:o AS jsonb) "
                "WHERE id = :id"
            ),
            {
                "c": json.dumps(new_condition) if new_condition is not None else None,
                "o": json.dumps(new_outcomes) if new_outcomes is not None else None,
                "id": rule_id,
            },
        )


def downgrade() -> None:
    """The shape is readable in both directions; going back flattens a hop's filter onto the far end."""
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, condition, outcomes FROM ontology_rules")).fetchall()

    def _back(clause: Any) -> Any:
        if isinstance(clause, dict) and clause.get("kind") == "path" and "hops" in clause:
            hops = clause.pop("hops") or []
            clause["links"] = [hop.get("link") for hop in hops]
            far = [hop for hop in hops if hop.get("where")]
            if far and hops and hops[-1].get("where"):
                clause["where"] = hops[-1]["where"]
        return clause

    def _walk_back(condition: Any) -> Any:
        if isinstance(condition, dict):
            for clause in condition.get("conditions") or []:
                _back(clause)
        return condition

    for rule_id, condition, outcomes in rows:
        new_condition = _walk_back(condition) if condition else condition
        new_outcomes = outcomes
        if outcomes:
            new_outcomes = []
            for outcome in outcomes:
                copy = dict(outcome)
                copy["when"] = _walk_back(copy.get("when"))
                new_outcomes.append(copy)
        bind.execute(
            sa.text(
                "UPDATE ontology_rules SET condition = CAST(:c AS jsonb), outcomes = CAST(:o AS jsonb) "
                "WHERE id = :id"
            ),
            {
                "c": json.dumps(new_condition) if new_condition is not None else None,
                "o": json.dumps(new_outcomes) if new_outcomes is not None else None,
                "id": rule_id,
            },
        )
