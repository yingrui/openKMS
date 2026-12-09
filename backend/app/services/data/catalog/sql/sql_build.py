"""Shared SQL builders for the data layer (relationship joins + filter conditions).

Used by the query engine so join traversal and filter semantics have one home.
"""
from __future__ import annotations

from typing import Any

from app.models.dataset import Dataset
from app.models.dataset_join import DatasetJoin
from app.services.data.catalog.datasets.dataset_tables import is_valid_identifier

_OP_MAP = {"=": "=", "!=": "<>", ">": ">", ">=": ">=", "<": "<", "<=": "<=", "like": "LIKE"}
VALID_OPS = tuple(_OP_MAP) + ("in", "not_in", "between", "is_null", "is_not_null")


class SqlBuildError(ValueError):
    """Raised when a generated query is invalid; wrapped by callers."""


def qualified_table(schema: str | None, table: str | None) -> str | None:
    """`"schema"."table"`, or **None** when either part is not a plain identifier.

    Both callers raise their own error (a bad rule, a bad edit) but must agree on what counts as a table name: a second
    copy of `f'"{schema}"."{table}"'` is how the validation drifts away from the quoting.
    """
    from app.services.data.catalog.datasets.dataset_tables import is_valid_identifier

    if not (schema and table and is_valid_identifier(schema) and is_valid_identifier(table)):
        return None
    return f"{quote_identifier(schema)}.{quote_identifier(table)}"


def quote_identifier(identifier: str) -> str:
    """`"column"`, with embedded quotes doubled. Callers validate the identifier first."""
    return '"' + str(identifier).replace('"', '""') + '"'


def join_alias(index: int) -> str:
    """The SQL alias of the ``index``-th relationship in a metric's join list."""
    return f"j{index}"


def join_dataset_aliases(
    base_dataset: Dataset,
    join_ids: list[str] | None,
    *,
    joins_by_id: dict[str, DatasetJoin],
    datasets_by_id: dict[str, Dataset],
) -> tuple[dict[str, str], set[str]]:
    """``dataset id → alias`` plus datasets that appear in more than one join.

    A field of one of those datasets can be selected/grouped/filtered, so the resolver needs the
    same alias `build_joins_sql` emits — this is that single source of truth. When the same dataset
    is reached by two relationships, callers must not silently pick the last alias; they raise on
    field resolve instead.
    """
    aliases: dict[str, str] = {}
    ambiguous: set[str] = set()
    for i, join_id in enumerate(join_ids or []):
        join = joins_by_id.get(join_id)
        if not join:
            continue
        if join.from_dataset_id == base_dataset.id:
            other_id = join.to_dataset_id
        elif join.to_dataset_id == base_dataset.id:
            other_id = join.from_dataset_id
        else:
            continue
        if other_id not in datasets_by_id:
            continue
        if other_id in ambiguous:
            continue
        if other_id in aliases:
            aliases.pop(other_id)
            ambiguous.add(other_id)
            continue
        aliases[other_id] = join_alias(i)
    return aliases, ambiguous


def build_joins_sql(
    base_dataset: Dataset,
    join_ids: list[str],
    *,
    joins_by_id: dict[str, DatasetJoin],
    datasets_by_id: dict[str, Dataset],
) -> list[str]:
    """Build ``<JOIN> "<schema>"."<table>" jN ON …`` clauses for a base dataset."""
    joins_sql: list[str] = []
    for i, join_id in enumerate(join_ids):
        join = joins_by_id.get(join_id)
        if not join:
            raise SqlBuildError(f"Relationship '{join_id}' not found.")
        if join.from_dataset_id == base_dataset.id:
            other_id, base_is_from = join.to_dataset_id, True
        elif join.to_dataset_id == base_dataset.id:
            other_id, base_is_from = join.from_dataset_id, False
        else:
            raise SqlBuildError(f"Relationship '{join_id}' does not touch the base dataset.")
        other = datasets_by_id.get(other_id)
        if not other:
            raise SqlBuildError("Joined dataset not found.")
        if not (is_valid_identifier(other.schema_name) and is_valid_identifier(other.table_name)):
            raise SqlBuildError("Invalid joined table.")
        alias = join_alias(i)
        from_cols = list(join.from_columns or [])
        to_cols = list(join.to_columns or [])
        if len(from_cols) != len(to_cols) or not from_cols:
            raise SqlBuildError("Relationship columns are not aligned.")
        ons: list[str] = []
        for s, t in zip(from_cols, to_cols, strict=True):
            if not (
                isinstance(s, str)
                and isinstance(t, str)
                and is_valid_identifier(s)
                and is_valid_identifier(t)
            ):
                raise SqlBuildError("Invalid relationship column.")
            ons.append(
                f'base."{s}" = {alias}."{t}"' if base_is_from else f'base."{t}" = {alias}."{s}"'
            )
        join_kind = "INNER" if join.required else "LEFT"
        joins_sql.append(
            f'{join_kind} JOIN "{other.schema_name}"."{other.table_name}" {alias} ON '
            + " AND ".join(ons)
        )
    return joins_sql


def build_conditions(
    conditions: list[tuple[str, str, Any]] | None,
    *,
    key_prefix: str = "f",
) -> tuple[list[str], dict[str, Any]]:
    """Build parameterized ``<expr> <op> :param`` conditions.

    ``expr`` is a **trusted, already-qualified SQL expression** (a field's resolved SQL);
    operators and values are validated/parameterized here. ``key_prefix`` keeps definition
    filters and request filters from colliding when both contribute params.
    """
    params: dict[str, Any] = {}
    where: list[str] = []
    for i, (expr, op, val) in enumerate(conditions or []):
        if not (isinstance(expr, str) and expr.strip()):
            raise SqlBuildError("Invalid filter expression.")
        if op not in VALID_OPS:
            raise SqlBuildError(f"Unsupported operator '{op}'.")
        if op == "is_null":
            where.append(f"{expr} IS NULL")
        elif op == "is_not_null":
            where.append(f"{expr} IS NOT NULL")
        elif op in ("in", "not_in"):
            if not isinstance(val, list):
                raise SqlBuildError("IN filter value must be a list.")
            keys: list[str] = []
            for j, v in enumerate(val):
                k = f"{key_prefix}{i}_{j}"
                params[k] = v
                keys.append(f":{k}")
            where.append(f"{expr} {'IN' if op == 'in' else 'NOT IN'} ({', '.join(keys)})")
        elif op == "between":
            if not isinstance(val, (list, tuple)) or len(val) != 2:
                raise SqlBuildError("BETWEEN needs a two-value list.")
            params[f"{key_prefix}{i}_lo"], params[f"{key_prefix}{i}_hi"] = val[0], val[1]
            where.append(f"{expr} BETWEEN :{key_prefix}{i}_lo AND :{key_prefix}{i}_hi")
        else:
            k = f"{key_prefix}{i}"
            params[k] = val
            where.append(f"{expr} {_OP_MAP[op]} :{k}")
    return where, params
