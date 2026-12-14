"""A rule is there or it is deleted: drop the status column.

Revision ID: ort6nostatus
Revises: ort5outcomes
Create Date: 2026-12-14

`retired` was a second way to stop a rule that kept the row and cleared the values. Deleting does exactly that
and leaves no half-present rule behind, so the state and the column both go. Nothing downstream read `status`
except a filter and a guard.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "ort6nostatus"
down_revision: Union[str, Sequence[str], None] = "ort5outcomes"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Anything still marked retired was already cleared; deleting the row is what the user meant by it.
    op.execute("DELETE FROM ontology_rules WHERE status = 'retired'")
    op.drop_column("ontology_rules", "status")


def downgrade() -> None:
    op.add_column(
        "ontology_rules",
        sa.Column("status", sa.String(length=16), nullable=False, server_default="active"),
    )
