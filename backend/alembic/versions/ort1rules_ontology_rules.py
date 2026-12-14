"""Ontology rules: a business judgement over a type, with an owner and a version.

Revision ID: ort1rules
Revises: b9c0d1e2f3a4
Create Date: 2026-11-24

New table only. `target_property` is unique per scope type in Postgres terms — NULLs are distinct
there, so `filter` / `violation` rules (which have no target property) never collide, while two
`derive_property` rules writing one property are refused by the database rather than by a check
somebody can forget to call.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "ort1rules"
down_revision: Union[str, Sequence[str], None] = "b9c0d1e2f3a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "ontology_rules",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=256), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("scope_type_id", sa.String(length=64), nullable=False),
        sa.Column("condition", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("product", sa.String(length=32), nullable=False, server_default="derive_property"),
        sa.Column("target_property", sa.String(length=128), nullable=True),
        sa.Column("target_value", sa.String(length=256), nullable=True),
        sa.Column("owner", sa.String(length=256), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="active"),
        sa.Column("effective_from", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("hit_count", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["scope_type_id"], ["object_types.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_ontology_rules_scope_type_id", "ontology_rules", ["scope_type_id"])
    op.create_index(
        "uq_ontology_rules_target_property",
        "ontology_rules",
        ["scope_type_id", "target_property"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_ontology_rules_target_property", table_name="ontology_rules")
    op.drop_index("ix_ontology_rules_scope_type_id", table_name="ontology_rules")
    op.drop_table("ontology_rules")
