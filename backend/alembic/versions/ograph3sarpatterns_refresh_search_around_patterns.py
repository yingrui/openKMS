"""Refresh ontology permission patterns with the saved Search Around routes.

Revision ID: ograph3sarpattern
Revises: ograph2saround
Create Date: 2026-12-22
"""

from __future__ import annotations

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "ograph3sarpattern"
down_revision: Union[str, Sequence[str], None] = "ograph2saround"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if "security_permissions" not in sa.inspect(bind).get_table_names():
        return

    from app.services.identity.permissions.permission_catalog import PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE
    from app.services.identity.permissions.permission_default_patterns import default_patterns_for_key

    for key in (PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE):
        frontend, backend = default_patterns_for_key(key)
        bind.execute(
            sa.text(
                """
                UPDATE security_permissions SET
                  frontend_route_patterns = CAST(:fe AS jsonb),
                  backend_api_patterns = CAST(:be AS jsonb)
                WHERE key = :k
                """
            ),
            {"fe": json.dumps(frontend), "be": json.dumps(backend), "k": key},
        )


def downgrade() -> None:
    """Patterns are refreshed from code defaults; there is nothing meaningful to restore."""
