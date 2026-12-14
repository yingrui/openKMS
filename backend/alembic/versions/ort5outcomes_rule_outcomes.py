"""A derive rule writes one of several values: outcomes replace (condition, target_value).

Revision ID: ort5outcomes
Revises: ort4transitive
Create Date: 2026-12-14

A flag ("yes when it matches") cannot express a classification (small / medium / large). Storing the pair in
two columns also meant two truths for one product, so the existing pairs are folded into `outcomes` and the value
column goes away. `condition` stays, as the carrier for `filter` rules.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "ort5outcomes"
down_revision: Union[str, Sequence[str], None] = "ort4transitive"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("ontology_rules", sa.Column("outcomes", postgresql.JSONB(astext_type=sa.Text()), nullable=True))
    # Every existing derive rule becomes a one-band rule, and its condition moves with the value it produced.
    op.execute(
        """
        UPDATE ontology_rules
        SET outcomes = jsonb_build_array(jsonb_build_object('when', condition, 'value', target_value)),
            condition = NULL
        WHERE product = 'derive_property' AND target_value IS NOT NULL
        """
    )
    op.drop_column("ontology_rules", "target_value")


def downgrade() -> None:
    op.add_column("ontology_rules", sa.Column("target_value", sa.String(length=256), nullable=True))
    # Downgrade keeps the first band only: the column can hold one value, and guessing a merge would be worse.
    op.execute(
        """
        UPDATE ontology_rules
        SET condition = outcomes -> 0 -> 'when',
            target_value = outcomes -> 0 ->> 'value'
        WHERE product = 'derive_property' AND outcomes IS NOT NULL
        """
    )
    op.drop_column("ontology_rules", "outcomes")
