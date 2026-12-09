"""Domain object associations inside a bounded context; seed from link types.

Revision ID: z7a8b9c0d1e2
Revises: y6z7a8b9c0d1
Create Date: 2026-12-04
"""

from __future__ import annotations

import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "z7a8b9c0d1e2"
down_revision: Union[str, Sequence[str], None] = "y6z7a8b9c0d1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Display labels we typed by hand → Object Type names used elsewhere in the language.
_MARGIN_RENAMES = (
    ("毛利率市场", "MarginMarket"),
    ("价盘政策", "MarginPricePolicy"),
    ("毛利产品", "MarginProduct"),
    ("毛利经销商", "MarginDistributor"),
)


def upgrade() -> None:
    op.create_table(
        "domain_context_object_associations",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("context_id", sa.String(length=64), nullable=False),
        sa.Column("from_object_id", sa.String(length=64), nullable=False),
        sa.Column("to_object_id", sa.String(length=64), nullable=False),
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
        sa.ForeignKeyConstraint(
            ["from_object_id"], ["domain_context_objects.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["to_object_id"], ["domain_context_objects.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "context_id",
            "from_object_id",
            "to_object_id",
            "name",
            name="uq_domain_context_object_associations_pair_name",
        ),
    )
    op.create_index(
        "ix_domain_context_object_associations_context_id",
        "domain_context_object_associations",
        ["context_id"],
    )
    op.create_index(
        "ix_domain_context_object_associations_from_object_id",
        "domain_context_object_associations",
        ["from_object_id"],
    )
    op.create_index(
        "ix_domain_context_object_associations_to_object_id",
        "domain_context_object_associations",
        ["to_object_id"],
    )
    op.create_index(
        "ix_domain_context_object_associations_created_by",
        "domain_context_object_associations",
        ["created_by"],
    )

    bind = op.get_bind()
    for old, new in _MARGIN_RENAMES:
        bind.execute(
            sa.text(
                """
                UPDATE domain_context_objects
                SET name = :new,
                    description = COALESCE(
                      NULLIF(BTRIM(description), ''),
                      :old
                    )
                WHERE name = :old
                  AND NOT EXISTS (
                    SELECT 1 FROM domain_context_objects AS other
                    WHERE other.context_id = domain_context_objects.context_id
                      AND other.name = :new
                      AND other.id <> domain_context_objects.id
                  )
                """
            ),
            {"old": old, "new": new},
        )

    insp = sa.inspect(bind)
    if "link_types" not in insp.get_table_names() or "object_types" not in insp.get_table_names():
        return

    links = bind.execute(
        sa.text(
            """
            SELECT
              COALESCE(lt.api_name, lt.name) AS link_name,
              lt.description AS link_description,
              src.name AS src_name,
              src.api_name AS src_api_name,
              tgt.name AS tgt_name,
              tgt.api_name AS tgt_api_name
            FROM link_types AS lt
            JOIN object_types AS src ON src.id = lt.source_object_type_id
            JOIN object_types AS tgt ON tgt.id = lt.target_object_type_id
            """
        )
    ).fetchall()

    objects = bind.execute(
        sa.text("SELECT id, context_id, name FROM domain_context_objects")
    ).fetchall()
    by_ctx_key: dict[tuple[str, str], str] = {}
    for obj_id, context_id, name in objects:
        by_ctx_key[(context_id, name.lower())] = obj_id

    seen: set[tuple[str, str, str, str]] = set()
    for link_name, link_description, src_name, src_api, tgt_name, tgt_api in links:
        src_keys = {k.lower() for k in (src_name, src_api) if k}
        tgt_keys = {k.lower() for k in (tgt_name, tgt_api) if k}
        for (context_id, key), from_id in list(by_ctx_key.items()):
            if key not in src_keys:
                continue
            for tgt_key in tgt_keys:
                to_id = by_ctx_key.get((context_id, tgt_key))
                if not to_id:
                    continue
                uniq = (context_id, from_id, to_id, link_name)
                if uniq in seen:
                    continue
                seen.add(uniq)
                bind.execute(
                    sa.text(
                        """
                        INSERT INTO domain_context_object_associations
                          (id, context_id, from_object_id, to_object_id, name, description)
                        VALUES
                          (:id, :context_id, :from_id, :to_id, :name, :description)
                        """
                    ),
                    {
                        "id": str(uuid.uuid4()),
                        "context_id": context_id,
                        "from_id": from_id,
                        "to_id": to_id,
                        "name": link_name,
                        "description": link_description,
                    },
                )


def downgrade() -> None:
    op.drop_index(
        "ix_domain_context_object_associations_created_by",
        table_name="domain_context_object_associations",
    )
    op.drop_index(
        "ix_domain_context_object_associations_to_object_id",
        table_name="domain_context_object_associations",
    )
    op.drop_index(
        "ix_domain_context_object_associations_from_object_id",
        table_name="domain_context_object_associations",
    )
    op.drop_index(
        "ix_domain_context_object_associations_context_id",
        table_name="domain_context_object_associations",
    )
    op.drop_table("domain_context_object_associations")
