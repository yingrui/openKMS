"""Refresh ontology permission patterns with the rule routes.

Revision ID: ort2patterns
Revises: ort1rules
Create Date: 2026-11-24

`/api/ontology-rules*` and `/ontology-rules*` were added to the `ontology:read` / `ontology:write`
defaults, but an existing database keeps the patterns it seeded. This rewrites those two keys from
`permission_default_patterns`, so strict mode covers the new surface without anyone re-seeding by hand.

Adding the routes to a role or group stays a deliberate act; this migration touches patterns only.
"""

from __future__ import annotations

import json
from typing import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "ort2patterns"
down_revision: Sequence[str] | str = "ort1rules"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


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
