"""Replace context object-type membership with domain objects.

Revision ID: x5y6z7a8b9c0
Revises: w4x5y6z7a8b9
Create Date: 2026-12-04
"""

from __future__ import annotations

import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "x5y6z7a8b9c0"
down_revision: Union[str, Sequence[str], None] = "w4x5y6z7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "domain_context_objects",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("context_id", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=256), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=512), nullable=True),
        sa.Column("created_by_name", sa.String(length=256), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["context_id"], ["domain_contexts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "context_id",
            "name",
            name="uq_domain_context_objects_context_name",
        ),
    )
    op.create_index(
        "ix_domain_context_objects_context_id", "domain_context_objects", ["context_id"]
    )
    op.create_index(
        "ix_domain_context_objects_created_by", "domain_context_objects", ["created_by"]
    )

    bind = op.get_bind()
    rows = bind.execute(
        sa.text(
            """
            SELECT m.context_id, ot.name
            FROM domain_context_object_types AS m
            JOIN object_types AS ot ON ot.id = m.object_type_id
            ORDER BY m.context_id, ot.name
            """
        )
    ).fetchall()
    seen: set[tuple[str, str]] = set()
    for context_id, name in rows:
        key = (context_id, name)
        if key in seen:
            continue
        seen.add(key)
        bind.execute(
            sa.text(
                """
                INSERT INTO domain_context_objects (id, context_id, name)
                VALUES (:id, :context_id, :name)
                """
            ),
            {"id": str(uuid.uuid4()), "context_id": context_id, "name": name},
        )

    op.drop_table("domain_context_object_types")


def downgrade() -> None:
    op.create_table(
        "domain_context_object_types",
        sa.Column("context_id", sa.String(length=64), nullable=False),
        sa.Column("object_type_id", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["context_id"], ["domain_contexts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["object_type_id"], ["object_types.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("context_id", "object_type_id"),
    )
    op.drop_index("ix_domain_context_objects_created_by", table_name="domain_context_objects")
    op.drop_index("ix_domain_context_objects_context_id", table_name="domain_context_objects")
    op.drop_table("domain_context_objects")
