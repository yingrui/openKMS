"""Promote external service registrations to Domain Services."""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "p7q8r9s0t1u2"
down_revision: Union[str, Sequence[str], None] = "262f130d3433"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UNASSIGNED_CONTEXT_ID = "domain-context-unassigned"


def upgrade() -> None:
    op.create_table(
        "domain_contexts",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("api_name", sa.String(length=128), nullable=False),
        sa.Column("display_name", sa.String(length=256), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_by", sa.String(length=512), nullable=True),
        sa.Column("created_by_name", sa.String(length=256), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_domain_contexts_api_name", "domain_contexts", ["api_name"], unique=True)
    op.create_index("ix_domain_contexts_created_by", "domain_contexts", ["created_by"], unique=False)
    op.execute(
        sa.text(
            "INSERT INTO domain_contexts (id, api_name, display_name) "
            "VALUES (:id, 'unassigned', '未归类')"
        ).bindparams(id=UNASSIGNED_CONTEXT_ID)
    )

    op.rename_table("external_services", "domain_services")
    for old, new in (
        ("ix_external_services_api_name", "ix_domain_services_api_name"),
        ("ix_external_services_created_by", "ix_domain_services_created_by"),
        ("ix_external_services_cluster_id", "ix_domain_services_cluster_id"),
    ):
        op.execute(sa.text(f'ALTER INDEX "{old}" RENAME TO "{new}"'))

    op.add_column(
        "domain_services",
        sa.Column("context_id", sa.String(length=64), nullable=True),
    )
    op.execute(
        sa.text("UPDATE domain_services SET context_id = :context_id").bindparams(
            context_id=UNASSIGNED_CONTEXT_ID
        )
    )
    op.alter_column("domain_services", "context_id", nullable=False)
    op.create_foreign_key(
        "domain_services_context_id_fkey",
        "domain_services",
        "domain_contexts",
        ["context_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_domain_services_context_id", "domain_services", ["context_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_domain_services_context_id", table_name="domain_services")
    op.drop_constraint("domain_services_context_id_fkey", "domain_services", type_="foreignkey")
    op.drop_column("domain_services", "context_id")
    for old, new in (
        ("ix_domain_services_api_name", "ix_external_services_api_name"),
        ("ix_domain_services_created_by", "ix_external_services_created_by"),
        ("ix_domain_services_cluster_id", "ix_external_services_cluster_id"),
    ):
        op.execute(sa.text(f'ALTER INDEX "{old}" RENAME TO "{new}"'))
    op.rename_table("domain_services", "external_services")
    op.drop_index("ix_domain_contexts_created_by", table_name="domain_contexts")
    op.drop_index("ix_domain_contexts_api_name", table_name="domain_contexts")
    op.drop_table("domain_contexts")
