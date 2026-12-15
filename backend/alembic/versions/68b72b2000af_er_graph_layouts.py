"""ER diagram arrangements: one shared layout per scope (`catalog`, `dataset:<id>`, `model:<id>`).

Revision ID: 68b72b2000af
Revises: ort7pathhops
Create Date: 2026-12-15
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '68b72b2000af'
down_revision: Union[str, Sequence[str], None] = 'ort7pathhops'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('er_graph_layouts',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('scope', sa.String(length=128), nullable=False),
    sa.Column('positions', postgresql.JSONB(astext_type=sa.Text()), server_default='{}', nullable=False),
    sa.Column('collapsed', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False),
    sa.Column('updated_by', sa.String(length=512), nullable=True),
    sa.Column('updated_by_name', sa.String(length=256), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_er_graph_layouts_scope'), 'er_graph_layouts', ['scope'], unique=True)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_er_graph_layouts_scope'), table_name='er_graph_layouts')
    op.drop_table('er_graph_layouts')
