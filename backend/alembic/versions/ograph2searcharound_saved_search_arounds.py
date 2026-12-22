"""Saved Search Arounds: the panel's steps stored as a reusable resource.

Revision ID: ograph2saround
Revises: ograph1patterns
Create Date: 2026-12-22
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "ograph2saround"
down_revision: Union[str, Sequence[str], None] = "ograph1patterns"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "search_arounds",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=256), nullable=False),
        sa.Column("object_type_id", sa.String(length=64), nullable=False),
        sa.Column(
            "steps",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("owner_sub", sa.String(length=512), nullable=True),
        sa.Column("owner_name", sa.String(length=256), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["object_type_id"], ["object_types.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_search_arounds_object_type_id", "search_arounds", ["object_type_id"])
    op.create_index("ix_search_arounds_owner_sub", "search_arounds", ["owner_sub"])


def downgrade() -> None:
    op.drop_index("ix_search_arounds_owner_sub", table_name="search_arounds")
    op.drop_index("ix_search_arounds_object_type_id", table_name="search_arounds")
    op.drop_table("search_arounds")
