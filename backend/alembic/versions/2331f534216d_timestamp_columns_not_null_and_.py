"""The timestamp columns the models call NOT NULL, and the permission key as a unique index.

Revision ID: 2331f534216d
Revises: ograph3sarpattern
Create Date: 2026-12-23

Nineteen `created_at` / `updated_at` columns were created without `nullable=False` (several migrations
passed `nullable=True` explicitly) while the models declare `Mapped[datetime]`. `alembic check` compares
models with the **database**, so a database that has been running for a while and was repaired by hand
reports clean — while one built from the migrations, as CI builds it on every run, reports all nineteen as
`modify_nullable`. This migration brings the migrated shape in line with the models.

`security_permissions.key` is the same story from the other side: the table was created with
`UniqueConstraint("key", name="uq_security_permissions_key")`, the model declares
`unique=True, index=True` — a unique index, not a constraint.

Every step checks what is actually there first: an existing database already has the NOT NULL columns and
the index, and must not fail on a constraint it does not have.
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "2331f534216d"
down_revision: Union[str, Sequence[str], None] = "ograph3sarpattern"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

#: (table, column) pairs `alembic check` reports as `modify_nullable` on a freshly migrated database.
_NOT_NULL_COLUMNS: tuple[tuple[str, str], ...] = (
    ("api_models", "created_at"),
    ("api_models", "updated_at"),
    ("api_providers", "created_at"),
    ("api_providers", "updated_at"),
    ("article_attachments", "created_at"),
    ("article_channels", "created_at"),
    ("article_versions", "created_at"),
    ("articles", "created_at"),
    ("articles", "updated_at"),
    ("document_channels", "created_at"),
    ("documents", "created_at"),
    ("documents", "updated_at"),
    ("evaluation_items", "created_at"),
    ("evaluations", "created_at"),
    ("evaluations", "updated_at"),
    ("feature_toggles", "updated_at"),
    ("pipelines", "created_at"),
    ("pipelines", "updated_at"),
    ("security_permissions", "created_at"),
)

_PERMISSION_CONSTRAINT = "uq_security_permissions_key"
_PERMISSION_INDEX = "ix_security_permissions_key"


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    tables = set(insp.get_table_names())

    for table, column in _NOT_NULL_COLUMNS:
        if table not in tables:
            continue
        columns = {c["name"]: c for c in insp.get_columns(table)}
        current = columns.get(column)
        if current is None or not current.get("nullable", True):
            continue
        # A row written while the column was nullable would block the ALTER; backfill from the default.
        bind.execute(sa.text(f'UPDATE "{table}" SET "{column}" = now() WHERE "{column}" IS NULL'))
        op.alter_column(
            table,
            column,
            existing_type=postgresql.TIMESTAMP(timezone=True),
            nullable=False,
            existing_server_default=sa.text("now()"),
        )

    if "security_permissions" not in tables:
        return
    insp = sa.inspect(bind)
    constraints = {c["name"] for c in insp.get_unique_constraints("security_permissions")}
    indexes = {i["name"] for i in insp.get_indexes("security_permissions")}
    # Uniqueness must survive: drop the constraint only once the unique index is there (or about to be).
    if _PERMISSION_INDEX not in indexes:
        op.create_index(_PERMISSION_INDEX, "security_permissions", ["key"], unique=True)
    if _PERMISSION_CONSTRAINT in constraints:
        op.drop_constraint(_PERMISSION_CONSTRAINT, "security_permissions", type_="unique")


def downgrade() -> None:
    pass
