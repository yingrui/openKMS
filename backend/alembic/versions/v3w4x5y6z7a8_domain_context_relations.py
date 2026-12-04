"""domain context relations (Context Map edges)

Revision ID: v3w4x5y6z7a8
Revises: s0t1u2v3w4x5
Create Date: 2026-12-04
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "v3w4x5y6z7a8"
down_revision: Union[str, Sequence[str], None] = "s0t1u2v3w4x5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "domain_context_relations",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("from_context_id", sa.String(length=64), nullable=False),
        sa.Column("to_context_id", sa.String(length=64), nullable=False),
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
        sa.ForeignKeyConstraint(["from_context_id"], ["domain_contexts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["to_context_id"], ["domain_contexts.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "from_context_id <> to_context_id",
            name="ck_domain_context_relations_no_self",
        ),
        sa.UniqueConstraint(
            "kind",
            "from_context_id",
            "to_context_id",
            name="uq_domain_context_relations_kind_pair",
        ),
    )
    op.create_index(
        "ix_domain_context_relations_kind", "domain_context_relations", ["kind"]
    )
    op.create_index(
        "ix_domain_context_relations_from_context_id",
        "domain_context_relations",
        ["from_context_id"],
    )
    op.create_index(
        "ix_domain_context_relations_to_context_id",
        "domain_context_relations",
        ["to_context_id"],
    )
    op.create_index(
        "ix_domain_context_relations_created_by",
        "domain_context_relations",
        ["created_by"],
    )


def downgrade() -> None:
    op.drop_index("ix_domain_context_relations_created_by", table_name="domain_context_relations")
    op.drop_index("ix_domain_context_relations_to_context_id", table_name="domain_context_relations")
    op.drop_index(
        "ix_domain_context_relations_from_context_id", table_name="domain_context_relations"
    )
    op.drop_index("ix_domain_context_relations_kind", table_name="domain_context_relations")
    op.drop_table("domain_context_relations")
