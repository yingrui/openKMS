"""Replace a type's parents with the given objects."""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "ort3subclass"
down_revision: Union[str, Sequence[str], None] = "ort2patterns"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "object_type_parents",
        sa.Column("type_id", sa.String(length=64), nullable=False),
        sa.Column("parent_id", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["type_id"], ["object_types.id"], ondelete="CASCADE"),
        # A parent that something inherits from is not deletable while it is in use: losing the link
        # quietly would mean the child silently stops covering the parent's objects.
        sa.ForeignKeyConstraint(["parent_id"], ["object_types.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("type_id", "parent_id"),
        sa.CheckConstraint("type_id <> parent_id", name="ck_object_type_parents_not_self"),
    )
    op.create_index("ix_object_type_parents_parent_id", "object_type_parents", ["parent_id"])
    op.create_index("ix_object_type_parents_type_id", "object_type_parents", ["type_id"])


def downgrade() -> None:
    op.drop_index("ix_object_type_parents_type_id", table_name="object_type_parents")
    op.drop_index("ix_object_type_parents_parent_id", table_name="object_type_parents")
    op.drop_table("object_type_parents")
