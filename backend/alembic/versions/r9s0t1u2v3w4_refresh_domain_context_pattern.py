"""Refresh permission patterns after adding Domain Context creation."""

from __future__ import annotations

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "r9s0t1u2v3w4"
down_revision: Union[str, Sequence[str], None] = "q8r9s0t1u2v3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "security_permissions" not in insp.get_table_names():
        return

    from app.services.identity.permissions.permission_catalog import OPERATION_KEY_HINTS
    from app.services.identity.permissions.permission_default_patterns import default_patterns_for_key

    for hint in OPERATION_KEY_HINTS:
        frontend, backend = default_patterns_for_key(hint.key)
        conn.execute(
            sa.text(
                """
                UPDATE security_permissions SET
                  frontend_route_patterns = CAST(:frontend AS jsonb),
                  backend_api_patterns = CAST(:backend AS jsonb)
                WHERE key = :key
                """
            ),
            {
                "frontend": json.dumps(frontend),
                "backend": json.dumps(backend),
                "key": hint.key,
            },
        )


def downgrade() -> None:
    pass
