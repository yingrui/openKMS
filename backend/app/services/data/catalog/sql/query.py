"""Ad-hoc query of a semantic model — the Playground's engine (and the agent's).

One query shape, shared by the UI and the API: a **metric** (saved or a one-shot
``expression``) over **group-by fields**, **filters** on the model's fields, optional
``where`` / ``having`` fragments, an **order** and a **limit**. Read-only, with a
statement timeout and a row cap. ``FROM`` / ``JOIN`` are compiled here from the base
dataset and registered relationships — callers never submit those clauses.
"""
from __future__ import annotations

import asyncio
from typing import Any

import time

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.data_source import DataSource
from app.models.dataset import Dataset
from app.models.dataset_join import DatasetJoin
from app.models.metric_definition import MetricDefinition
from app.models.semantic_model_dataset import SemanticModelDataset
from app.models.semantic_model_field import SemanticModelField
from app.services.data.catalog.sql.expressions import ANSI, dialect_sql
from app.services.data.catalog.semantic.metric_refs import MetricRefError, expand, metric_references
from app.services.data.catalog.semantic.metrics import (
    DEFAULT_ROW_CAP,
    DEFAULT_TIMEOUT_MS,
    MetricError,
    resolve_joins,
    validate_metric_definition,
    validate_metric_filters,
    validate_sql_fragment,
)
from app.services.data.catalog.policy.entity_scope import (
    EntityScope,
    EntityScopeError,
    compile_entity_scope,
)
from app.services.data.catalog.semantic.semantic_model_fields import is_temporal_datatype, resolve_is_time
from app.services.data.catalog.sql.query_errors import (
    DATA,
    DEFINITION,
    REQUEST,
    QueryFailure,
    QueryFailureKind,
    classify_sql_error,
)
from app.services.data.catalog.sql.sql_build import (
    SqlBuildError,
    join_dataset_aliases,
    build_conditions,
    build_joins_sql,
)
from app.services.data.catalog.sql.sql_runner import run_readonly
from app.services.data.catalog.datasets.dataset_tables import is_valid_identifier
from app.services.data.catalog.sql.sql_build import quote_identifier

_BASE_ALIAS = "base"
GRANULARITIES = ("second", "minute", "hour", "day", "week", "month", "quarter", "year")
DEFAULT_LIMIT = 100



class QueryError(ValueError):
    """Raised when a query cannot run.

    The API layer turns it into a localized 400: `failure.code` is a stable code from
    `app/i18n/catalog.py`, `failure.kind` says who has to fix it (definition / data / request)
    and `failure.detail` carries the raw source text for the details line.
    """

    def __init__(self, message: str, failure: QueryFailure | None = None) -> None:
        super().__init__(message)
        self.failure = failure or QueryFailure("QUERY_FAILED", DATA)

    @property
    def code(self) -> str:
        return self.failure.code

    @property
    def kind(self) -> QueryFailureKind:
        return self.failure.kind

    @property
    def detail(self) -> str | None:
        return self.failure.detail


def field_sql(field: SemanticModelField, alias: str = _BASE_ALIAS) -> str:
    """A field's SQL, qualified with **its dataset's alias**."""
    if field.column_name:
        if not is_valid_identifier(field.column_name):
            raise QueryError(
                f"Field '{field.name}' has an invalid column.",
                QueryFailure("QUERY_UNKNOWN_COLUMN", DEFINITION),
            )
        return f"{alias}.{quote_identifier(field.column_name)}"
    expr = dialect_sql(field.expression, ANSI)
    if not expr:
        raise QueryError(
            f"Field '{field.name}' has no expression.",
            QueryFailure("QUERY_DEFINITION_INVALID", DEFINITION),
        )
    return expr


def dimension_sql(
    field: SemanticModelField, granularity: str | None, alias: str = _BASE_ALIAS
) -> str:
    """A field used as a group-by dimension; a time dimension is truncated to its grain."""
    expr = field_sql(field, alias)
    # Truncation is a timestamp operation. A text period column (`2026-W47`) already holds exactly one
    # period, so `date_trunc` on it is both meaningless and a SQL type error.
    if not (resolve_is_time(field.dimension, field.datatype) and is_temporal_datatype(field.datatype)):
        return expr
    grain = granularity if granularity in GRANULARITIES else "day"
    return f"date_trunc('{grain}', {expr})"


def build_sql(
    base: Dataset,
    *,
    metric_expr: str,
    dimensions: list[tuple[str, str]],
    joins_sql: list[str],
    where: list[str],
    having: list[str],
    order_by: list[str],
    limit: int,
) -> str:
    """Compose the statement: ``SELECT <dims>, (<metric>) AS value … [HAVING] [ORDER BY] LIMIT n``."""
    select = [f'{expr} AS {quote_identifier(alias)}' for expr, alias in dimensions]
    select.append(f'({metric_expr}) AS "value"')
    sql = f'SELECT {", ".join(select)} FROM "{base.schema_name}"."{base.table_name}" base'
    if joins_sql:
        sql += " " + " ".join(joins_sql)
    if where:
        sql += " WHERE " + " AND ".join(where)
    if dimensions:
        sql += " GROUP BY " + ", ".join(expr for expr, _ in dimensions)
    if having:
        sql += " HAVING " + " AND ".join(having)
    if order_by:
        sql += " ORDER BY " + ", ".join(order_by)
    return f"{sql} LIMIT {int(limit)}"


def _order_sql(ref: str, direction: str, value_expr: str, dims: dict[str, str]) -> str:
    """Order by the metric (`value`) or by a grouped dimension, never by raw SQL."""
    if direction not in ("asc", "desc"):
        raise QueryError(
            "Order direction must be 'asc' or 'desc'.",
            QueryFailure("QUERY_INVALID_REQUEST", REQUEST),
        )
    if ref == "value":
        return f"({value_expr}) {direction.upper()} NULLS LAST"
    if ref not in dims:
        raise QueryError(
            f"Cannot order by '{ref}': group by it first.",
            QueryFailure("QUERY_ORDER_NOT_GROUPED", REQUEST),
        )
    return f"{dims[ref]} {direction.upper()} NULLS LAST"


def resolve_field(
    ref: Any,
    by_id: dict[str, SemanticModelField],
    by_name: dict[str, list[SemanticModelField]],
    *,
    base_dataset_id: str | None = None,
) -> SemanticModelField:
    """A field of the metric's scope, by id **or** name."""
    if not isinstance(ref, str):
        raise QueryError(
            "A field reference must be a string.",
            QueryFailure("QUERY_INVALID_REQUEST", REQUEST),
        )
    field = by_id.get(ref)
    if field is not None:
        return field
    candidates = by_name.get(ref) or []
    if not candidates:
        raise QueryError(
            f"Field '{ref}' is not a field of this metric's scope.",
            QueryFailure("QUERY_UNKNOWN_FIELD", REQUEST, ref, params={"field": ref}),
        )
    if base_dataset_id is not None:
        for candidate in candidates:
            if candidate.dataset_id == base_dataset_id:
                return candidate
    if len(candidates) > 1:
        names = ", ".join(sorted({c.dataset_id for c in candidates}))
        raise QueryError(
            f"Field name '{ref}' is ambiguous across datasets ({names}); address it by id.",
            QueryFailure(
                "QUERY_AMBIGUOUS_FIELD",
                REQUEST,
                names,
                params={"field": ref, "datasets": names},
            ),
        )
    return candidates[0]


async def _model_metrics(db: AsyncSession, model_id: str) -> list[MetricDefinition]:
    return list(
        (
            await db.execute(
                select(MetricDefinition).where(MetricDefinition.semantic_model_id == model_id)
            )
        ).scalars().all()
    )


async def _load_metric(
    db: AsyncSession, model_id: str, ref: str
) -> MetricDefinition:
    """A metric of this model, addressed by id **or** name (agents prefer names)."""
    rows = await _model_metrics(db, model_id)
    for m in rows:
        if m.id == ref or m.name == ref:
            return m
    raise QueryError(
        f"Metric '{ref}' not found in this model.",
        QueryFailure("QUERY_UNKNOWN_METRIC", REQUEST),
    )


async def _expand_metric_refs(
    db: AsyncSession,
    model_id: str,
    sql: str,
    base_dataset_id: str,
    joins: list[str] | None,
    *,
    kind: str,
) -> str:
    """Inline `{{metric}}` references so a derived metric computes from other definitions."""
    if not metric_references(sql):
        return sql
    metrics = await _model_metrics(db, model_id)
    try:
        expanded, _used = expand(
            sql, metrics, base_dataset_id=base_dataset_id, joins=joins
        )
    except MetricRefError as exc:
        raise QueryError(str(exc), QueryFailure("QUERY_DEFINITION_INVALID", kind)) from exc
    # The inlined fragment must still be a single aggregate fragment.
    return validate_sql_fragment(expanded, what="expression")


async def _join_ids_for_requested_fields(
    db: AsyncSession,
    *,
    model_id: str,
    base: Dataset,
    join_ids: list[str] | None,
    field_names: list[str],
    member_dataset_ids: set[str] | None,
) -> list[str]:
    """Add the relationships a request needs, but only where they cannot multiply rows.

    A relationship is a foreign key **from the many side to the one side**, so joining that direction never
    changes how many rows the base contributes: filtering 明细 by `cycle` (a 方案 column) is safe. The reverse
    — reaching a many-side field from a one-side base — would repeat each base row once per match and
    silently inflate every `SUM`, so it is refused by name instead.

    A one-to-one relationship (`from_unique`) is the exception: its source side is unique too, so a base row
    matches at most one row there and the reverse walk cannot fan out. That is the only case in which this
    function adds a join against the direction of the foreign key.

    This belongs to the semantic model, not to the rules: a field's reachability is a property of the model's
    relationships, and a rule should only have to say which field it uses.
    """
    names = sorted({name for name in field_names if name})
    if not names:
        return list(join_ids or [])
    scope_datasets = set(member_dataset_ids or []) | {base.id}
    if member_dataset_ids is None:
        # Ad-hoc runs (the rule engine) do not carry the model's dataset list; read it, so a relationship
        # between two datasets *of this model* is eligible even when neither is the base.
        scope_datasets |= set(
            (
                await db.execute(
                    select(SemanticModelDataset.dataset_id).where(
                        SemanticModelDataset.semantic_model_id == model_id
                    )
                )
            ).scalars().all()
        )
    relationships = (
        await db.execute(
            select(DatasetJoin).where(
                DatasetJoin.from_dataset_id.in_(scope_datasets),
                DatasetJoin.to_dataset_id.in_(scope_datasets),
            )
        )
    ).scalars().all()
    if not relationships:
        return list(join_ids or [])
    fields = (
        await db.execute(
            select(SemanticModelField).where(
                SemanticModelField.semantic_model_id == model_id,
                SemanticModelField.name.in_(names),
            )
        )
    ).scalars().all()
    wanted_dataset = {f.name: f.dataset_id for f in fields}

    out, unreachable = _reachable_join_ids(
        relationships=relationships,
        wanted_dataset=wanted_dataset,
        base_id=base.id,
        field_names=names,
        join_ids=list(join_ids or []),
    )
    for name in unreachable:
        raise QueryError(
            f"Field '{name}' lives on the many side of a relationship from this metric's dataset; "
            "joining it would repeat each row and inflate sums. Aggregate it on its own dataset instead.",
            QueryFailure(
                "QUERY_FANOUT_FIELD", REQUEST, wanted_dataset.get(name), params={"field": name}
            ),
        )
    return out


def _reachable_join_ids(
    *,
    relationships: list[DatasetJoin],
    wanted_dataset: dict[str, str],
    base_id: str,
    field_names: list[str],
    join_ids: list[str],
) -> tuple[list[str], list[str]]:
    """Pick the relationships a request needs; return (join ids, field names that cannot be reached).

    Pure so the direction rule can be tested without a database: many→one always, and to→from only across a
    one-to-one relationship (`from_unique`), which is the single case where the reverse walk cannot fan out.
    """
    out = list(join_ids)
    joined = {base_id}
    for join in relationships:
        if join.id in out:
            joined.update({join.from_dataset_id, join.to_dataset_id})

    for _ in range(4):  # a chain A→B→C is reachable; a longer one is a modelling problem, not a query
        changed = False
        for name in field_names:
            target = wanted_dataset.get(name)
            if not target or target in joined:
                continue
            forward = [
                join
                for join in relationships
                if join.from_dataset_id in joined and join.to_dataset_id == target
            ]
            forward += [
                join
                for join in relationships
                if join.from_unique
                and join.to_dataset_id in joined
                and join.from_dataset_id == target
            ]
            if not forward:
                continue
            if forward[0].id not in out:
                out.append(forward[0].id)
            joined.add(target)
            changed = True
        if not changed:
            break

    unreachable = [
        name
        for name in field_names
        if (target := wanted_dataset.get(name))
        and target not in joined
        and any(
            join.to_dataset_id in joined
            and join.from_dataset_id == target
            and not join.from_unique
            for join in relationships
        )
    ]
    return out, unreachable


def _definition_filters(
    filters: list[dict[str, Any]] | None,
) -> list[tuple[str, str, Any]]:
    """Metric-owned column filters → parameterized conditions; invalid ones are definition errors."""
    try:
        cleaned = validate_metric_filters(filters)
    except MetricError as exc:
        raise QueryError(str(exc), QueryFailure("QUERY_DEFINITION_INVALID", DEFINITION)) from exc
    return [
        (f'{_BASE_ALIAS}.{quote_identifier(f["column"])}', str(f["op"]), f.get("value"))
        for f in cleaned
    ]


async def run_query(
    db: AsyncSession,
    *,
    model_id: str,
    metric: str | None = None,
    expression: dict[str, Any] | str | None = None,
    base_dataset_id: str | None = None,
    joins: list[str] | None = None,
    group_by: list[dict[str, Any]] | None = None,
    filters: list[dict[str, Any]] | None = None,
    where: str | None = None,
    having: str | None = None,
    order_by: list[dict[str, Any]] | None = None,
    limit: int | None = None,
    member_dataset_ids: set[str] | None = None,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
    entity_scope: EntityScope | None = None,
) -> tuple[str, list[str], list[dict[str, Any]], bool, int]:
    """Run one query of a semantic model.

    Either ``metric`` (saved definition) or ``expression`` (one-shot fragment +
    ``base_dataset_id`` / optional ``joins``). ``where`` / ``having`` are boolean
    fragments AND-ed into the matching clause.

    ``entity_scope`` is a granted data resource's row scope, compiled **against whichever
    base dataset this query reads** and AND-ed last, so nothing in the request can remove it.
    A condition that lives on a dimension table is enforced through an `EXISTS` over the
    model's relationships, so restricting by `industry` works for a metric based on
    `daily_basic` as well as for a query based on `stock_basic`.

    Returns ``(sql, columns, rows, capped, duration_ms)``.
    """
    has_metric = bool(metric and str(metric).strip())
    has_expression = expression is not None and (
        (isinstance(expression, str) and expression.strip())
        or (isinstance(expression, dict) and expression)
    )
    if has_metric == has_expression:
        raise QueryError(
            "Provide either metric or expression, not both.",
            QueryFailure("QUERY_INVALID_REQUEST", REQUEST),
        )

    definition: MetricDefinition | None = None
    metric_filters: list[dict[str, Any]] | None = None
    join_ids: list[str]

    if has_metric:
        definition = await _load_metric(db, model_id, str(metric).strip())
        base_id = definition.base_dataset_id
        join_ids = list(definition.joins or [])
        metric_filters = list(definition.filters or []) if definition.filters else None
        try:
            metric_expr = validate_metric_definition(
                name=definition.name,
                additivity=definition.additivity,
                expression=definition.expression,
            )
            metric_expr = await _expand_metric_refs(
                db, model_id, metric_expr, base_id, join_ids, kind=DEFINITION
            )
        except MetricError as exc:
            raise QueryError(
                str(exc), QueryFailure("QUERY_DEFINITION_INVALID", DEFINITION)
            ) from exc
    else:
        if not base_dataset_id:
            raise QueryError(
                "expression requires base_dataset.",
                QueryFailure("QUERY_INVALID_REQUEST", REQUEST),
            )
        base_id = base_dataset_id
        join_ids = list(joins or [])
        if isinstance(expression, str):
            expr_payload: dict[str, Any] = {
                "dialects": [{"dialect": "ANSI_SQL", "expression": expression}]
            }
        else:
            expr_payload = expression  # type: ignore[assignment]
        try:
            metric_expr = validate_metric_definition(
                name="adhoc", additivity="additive", expression=expr_payload
            )
            metric_expr = await _expand_metric_refs(
                db, model_id, metric_expr, base_id, join_ids, kind=REQUEST
            )
        except MetricError as exc:
            raise QueryError(
                str(exc), QueryFailure("QUERY_INVALID_REQUEST", REQUEST)
            ) from exc

    base = await db.get(Dataset, base_id)
    if not base:
        raise QueryError(
            "Base dataset not found.",
            QueryFailure(
                "QUERY_UNKNOWN_DATASET",
                DEFINITION if has_metric else REQUEST,
            ),
        )
    if member_dataset_ids is not None and base.id not in member_dataset_ids:
        raise QueryError(
            "The base dataset is not in this semantic model.",
            QueryFailure("QUERY_INVALID_REQUEST", REQUEST),
        )
    ds = await db.get(DataSource, base.data_source_id)
    if not ds or ds.kind != "postgresql":
        raise QueryError(
            "Queries only run on PostgreSQL datasets.",
            QueryFailure("QUERY_UNSUPPORTED_SOURCE", DATA),
        )

    join_ids = await _join_ids_for_requested_fields(
        db,
        model_id=model_id,
        base=base,
        join_ids=join_ids,
        field_names=[
            *(str(f.get("field")) for f in (filters or []) if isinstance(f, dict) and f.get("field")),
            *(
                str(entry.get("field"))
                for entry in (group_by or [])
                if isinstance(entry, dict) and entry.get("field")
            ),
        ],
        member_dataset_ids=member_dataset_ids,
    )

    try:
        joins_by_id, datasets_by_id = await resolve_joins(
            db, base, join_ids, member_dataset_ids=member_dataset_ids
        )
    except MetricError as exc:
        kind = DEFINITION if has_metric else REQUEST
        raise QueryError(str(exc), QueryFailure("QUERY_DEFINITION_INVALID", kind)) from exc

    alias_by_dataset, ambiguous_datasets = join_dataset_aliases(
        base,
        join_ids,
        joins_by_id=joins_by_id,
        datasets_by_id=datasets_by_id,
    )
    scope_ids = [base.id, *alias_by_dataset, *ambiguous_datasets]

    field_rows = (
        await db.execute(
            select(SemanticModelField).where(
                SemanticModelField.semantic_model_id == model_id,
                SemanticModelField.dataset_id.in_(scope_ids),
            )
        )
    ).scalars().all()
    ordered = sorted(field_rows, key=lambda f: 0 if f.dataset_id == base.id else 1)
    by_id = {f.id: f for f in ordered}
    by_name: dict[str, list[SemanticModelField]] = {}
    for f in ordered:
        by_name.setdefault(f.name, []).append(f)

    def alias_for(field: SemanticModelField) -> str:
        if field.dataset_id in ambiguous_datasets:
            raise QueryError(
                f"Dataset for field '{field.name}' is reached by more than one relationship; "
                "address the field after removing the duplicate join.",
                QueryFailure(
                    "QUERY_AMBIGUOUS_FIELD",
                    REQUEST,
                    field.dataset_id,
                    params={"field": field.name, "datasets": field.dataset_id},
                ),
            )
        return alias_by_dataset.get(field.dataset_id, _BASE_ALIAS)

    dimensions: list[tuple[str, str]] = []
    dims_by_name: dict[str, str] = {}
    for entry in group_by or []:
        ref = entry.get("field") if isinstance(entry, dict) else entry
        field = resolve_field(ref, by_id, by_name, base_dataset_id=base.id)
        expr = dimension_sql(
            field,
            entry.get("granularity") if isinstance(entry, dict) else None,
            alias_for(field),
        )
        dimensions.append((expr, field.name))
        dims_by_name[field.name] = expr

    definition_conditions = _definition_filters(metric_filters)
    request_conditions: list[tuple[str, str, Any]] = []
    for f in filters or []:
        filtered = resolve_field(f.get("field"), by_id, by_name, base_dataset_id=base.id)
        request_conditions.append(
            (field_sql(filtered, alias_for(filtered)), str(f.get("op")), f.get("value"))
        )

    capped_limit = min(max(1, int(limit or DEFAULT_LIMIT)), DEFAULT_ROW_CAP)
    try:
        joins_sql = build_joins_sql(
            base,
            join_ids,
            joins_by_id=joins_by_id,
            datasets_by_id=datasets_by_id,
        )
    except SqlBuildError as exc:
        kind = DEFINITION if has_metric else REQUEST
        raise QueryError(str(exc), QueryFailure("QUERY_DEFINITION_INVALID", kind)) from exc

    try:
        def_where, def_params = build_conditions(definition_conditions, key_prefix="d")
    except SqlBuildError as exc:
        raise QueryError(
            str(exc), QueryFailure("QUERY_DEFINITION_INVALID", DEFINITION)
        ) from exc
    try:
        req_where, req_params = build_conditions(request_conditions, key_prefix="r")
    except SqlBuildError as exc:
        raise QueryError(
            str(exc), QueryFailure("QUERY_INVALID_REQUEST", REQUEST)
        ) from exc

    where_parts = [*def_where, *req_where]
    params = {**def_params, **req_params}
    having_parts: list[str] = []
    if where and str(where).strip():
        try:
            where_parts.append(validate_sql_fragment(str(where), what="where"))
        except MetricError as exc:
            raise QueryError(
                str(exc), QueryFailure("QUERY_INVALID_REQUEST", REQUEST)
            ) from exc
    if having and str(having).strip():
        try:
            having_parts.append(validate_sql_fragment(str(having), what="having"))
        except MetricError as exc:
            raise QueryError(
                str(exc), QueryFailure("QUERY_INVALID_REQUEST", REQUEST)
            ) from exc

    order = [
        _order_sql(str(o.get("field")), str(o.get("direction") or "asc"), metric_expr, dims_by_name)
        for o in (order_by or [])
        if isinstance(o, dict)
    ]
    # Resource row policy: ANDed onto the base table, after definition and request filters —
    # callers can narrow the result, never widen it, and cannot drop this part.
    policy_where: list[str] = []
    policy_params: dict[str, Any] = {}
    if entity_scope is not None and entity_scope.policy:
        try:
            policy_where, policy_params = compile_entity_scope(
                entity_scope, base_dataset_id=base.id, base_alias=_BASE_ALIAS, key_prefix="p"
            )
        except EntityScopeError as exc:
            raise QueryError(str(exc), exc.failure) from exc
    sql = build_sql(
        base,
        metric_expr=metric_expr,
        dimensions=dimensions,
        joins_sql=joins_sql,
        where=[*where_parts, *policy_where],
        having=having_parts,
        order_by=order,
        limit=capped_limit + 1,
    )

    started = time.perf_counter()
    try:
        rows = await asyncio.to_thread(
            run_readonly, ds, sql, {**params, **policy_params}, timeout_ms=timeout_ms
        )
    except (SQLAlchemyError, OSError, TypeError, ValueError) as exc:
        failure = classify_sql_error(exc)
        raise QueryError(f"Query failed: {exc}", failure) from exc
    duration_ms = int((time.perf_counter() - started) * 1000)

    capped = len(rows) > capped_limit
    rows = rows[:capped_limit]
    columns = [*[name for _, name in dimensions], "value"]
    return sql, columns, rows, capped, duration_ms
