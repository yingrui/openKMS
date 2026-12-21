"""Refresh the ontology:read patterns with the links-between route.

Revision ID: ograph1patterns
Revises: erg2mediapatterns
Create Date: 2026-12-21

`POST /api/object-types/links-between` was added to the `ontology:read` defaults, but an existing database keeps the
patterns it seeded. This rewrites that key from `permission_default_patterns`.
"""

from __future__ import annotations

import json
from typing import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "ograph1patterns"
down_revision: Sequence[str] | str = "erg2mediapatterns"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    if "security_permissions" not in sa.inspect(bind).get_table_names():
        return

    from app.services.identity.permissions.permission_catalog import PERM_ONTOLOGY_READ
    from app.services.identity.permissions.permission_default_patterns import default_patterns_for_key

    frontend, backend = default_patterns_for_key(PERM_ONTOLOGY_READ)
    bind.execute(
        sa.text(
            """
            UPDATE security_permissions SET
              frontend_route_patterns = CAST(:fe AS jsonb),
              backend_api_patterns = CAST(:be AS jsonb)
            WHERE key = :k
            """
        ),
        {"fe": json.dumps(frontend), "be": json.dumps(backend), "k": PERM_ONTOLOGY_READ},
    )


def downgrade() -> None:
    """Patterns are refreshed from code defaults; there is nothing meaningful to restore."""
