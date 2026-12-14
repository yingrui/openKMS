"""A link type can declare that it composes with itself.

Revision ID: ort4transitive
Revises: ort3subclass
Create Date: 2026-11-24

`A supplies B supplies C` meaning `A supplies C` is a statement about the business, not something to infer
from the rows. Declared, so a reader — an agent, a query hint, a future path expander — knows a relation may
be walked instead of stopping at the first neighbour.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "ort4transitive"
down_revision: Union[str, Sequence[str], None] = "ort3subclass"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "link_types",
        sa.Column("is_transitive", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("link_types", "is_transitive")
