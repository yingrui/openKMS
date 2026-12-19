"""Wire media:read / media:write: patterns for the media routes, and the roles that read documents.

Revision ID: erg2mediapatterns
Revises: erg1refreshpatterns
Create Date: 2026-12-15

Media had no operation key in front of it: its routes were gated by the feature toggle and the
channel ACL, and `media:read` / `media:write` sat in the catalog with no patterns and no role
holder — so global search, which asked for `media:read`, only ever found an asset for an `all`
holder. This gives media the same shape as documents and articles:

* patterns on the two keys (frontend `/media`, the media API and its channel tree, plus `/search`
  on the read side so a media-only reader can open the search page);
* the keys granted to every role that already reads (or writes) documents — the `user` role holds
  both, so nothing changes for a member who could open the Media page before.
"""

from __future__ import annotations

import json
import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "erg2mediapatterns"
down_revision: Union[str, Sequence[str], None] = "erg1refreshpatterns"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _grant(conn, role_id: str, key: str) -> None:
    exists = conn.execute(
        sa.text(
            "SELECT 1 FROM security_role_permissions WHERE role_id = :r AND permission_key = :k LIMIT 1"
        ),
        {"r": role_id, "k": key},
    ).fetchone()
    if exists:
        return
    conn.execute(
        sa.text(
            "INSERT INTO security_role_permissions (id, role_id, permission_key) VALUES (:id, :r, :k)"
        ),
        {"id": str(uuid.uuid4()), "r": role_id, "k": key},
    )


def _roles_with_key(conn, key: str) -> list[str]:
    rows = conn.execute(
        sa.text("SELECT DISTINCT role_id FROM security_role_permissions WHERE permission_key = :k"),
        {"k": key},
    ).fetchall()
    return [row[0] for row in rows]


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "security_permissions" not in insp.get_table_names():
        return

    from app.services.identity.permissions.permission_catalog import (
        PERM_DOCUMENTS_READ,
        PERM_DOCUMENTS_WRITE,
        PERM_MEDIA_READ,
        PERM_MEDIA_WRITE,
    )
    from app.services.identity.permissions.permission_default_patterns import (
        default_patterns_for_key,
    )

    for key in (PERM_MEDIA_READ, PERM_MEDIA_WRITE):
        fe, be = default_patterns_for_key(key)
        conn.execute(
            sa.text(
                """
                UPDATE security_permissions SET
                  frontend_route_patterns = CAST(:fe AS jsonb),
                  backend_api_patterns = CAST(:be AS jsonb)
                WHERE key = :k
                """
            ),
            {"fe": json.dumps(fe), "be": json.dumps(be), "k": key},
        )

    if "security_role_permissions" not in insp.get_table_names():
        return
    for source, target in (
        (PERM_DOCUMENTS_READ, PERM_MEDIA_READ),
        (PERM_DOCUMENTS_WRITE, PERM_MEDIA_WRITE),
    ):
        for role_id in _roles_with_key(conn, source):
            _grant(conn, role_id, target)


def downgrade() -> None:
    pass
