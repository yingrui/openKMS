"""Datasets API – CRUD and list tables from DataSource (admin-only)."""
import asyncio
import uuid
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import String, cast, func, or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.constants import MAX_PAGE_SIZE
from app.api.auth import require_any_permission, require_auth, require_permission
from app.api.query_errors import query_failure_detail
from app.services.identity.permissions.permission_catalog import PERM_DATA_READ, PERM_DATA_WRITE
from app.database import get_db
from app.services.identity.acl.data_scope import bootstrap_owner_acl
from app.services.identity.acl.resource_list_acl import readable_id_filter
from app.services.workspace.evaluations.dataset_scope import (
    load_dataset_scoped,
    require_dataset_manage,
    require_dataset_write,
)
from app.services.identity.acl.resource_acl_constants import PERM_READ, RT_DATASET
from app.services.data.catalog.property_types import (
    map_source_type_to_ontology,
    normalize_postgresql_column_type,
)
from app.models.data_source import DataSource
from app.models.dataset import Dataset
from app.models.dataset_profile import DatasetProfile
from app.models.dataset_column import DatasetColumn
from app.models.semantic_model import SemanticModel
from app.models.semantic_model_field import SemanticModelField
from app.services.data.catalog.datasets.dataset_rows import query_dataset_rows, query_dataset_summary
from app.services.data.catalog.datasets.file_datasets import create_file_dataset
from app.services.data.catalog.sql.query import QueryError
from app.services.data.catalog.policy.row_filters import RowFilterError
from app.services.data.catalog.datasets.columns import (
    ColumnError,
    annotation_map,
    invalidate_columns,
    set_annotation,
)
from app.services.data.catalog.semantic.time_role import resolve_time_role
from app.services.data.catalog.datasets.profile import (
    ProfileError,
    compute_profile,
    list_schema_history,
    snapshot_schema_if_changed,
    store_profile,
)
from app.schemas.dataset import (
    ColumnMetadata,
    ColumnDescriptionUpdate,
    DatasetCreate,
    DatasetFacet,
    DatasetFacetsResponse,
    DatasetListResponse,
    DatasetProfileResponse,
    DatasetResponse,
    DatasetRowsResponse,
    DatasetRowsQuery,
    DatasetSummaryQuery,
    DatasetSummaryResponse,
    DatasetUpdate,
    SchemaSnapshotResponse,
    TableInfo,
)
from app.services.data.catalog.datasets.dataset_tables import (
    is_valid_identifier,
    pg_engine_for_datasource,
)


router = APIRouter(
    prefix="/datasets",
    tags=["datasets"],
    dependencies=[Depends(require_auth)],
)

_DATASET_VIEW = (PERM_DATA_READ,)


def _reject_file_dataset(dataset: Dataset, action: str) -> None:
    """A file dataset is not SQL-addressable: say so instead of failing three layers down."""
    if (dataset.kind or "table") == "file":
        raise HTTPException(
            status_code=400,
            detail=(
                f"{action} reads a table with SQL, which a file dataset is not. "
                "Read its versions through /api/dataset-versions/{id}/{version}/rows instead."
            ),
        )


def _dataset_response(d: Dataset, data_source_name: str | None) -> DatasetResponse:
    return DatasetResponse(
        id=d.id,
        data_source_id=d.data_source_id,
        data_source_name=data_source_name,
        kind=d.kind or "table",
        schema_name=d.schema_name,
        table_name=d.table_name,
        display_name=d.display_name,
        description=d.description,
        owner_sub=d.owner_sub,
        domain=d.domain,
        tags=d.tags or [],
        business_definition=d.business_definition,
        sensitivity=d.sensitivity,
        primary_key_columns=d.primary_key_columns,
        unique_keys=d.unique_keys or [],
        ai_context=d.ai_context,
        is_editable=d.is_editable,
        created_at=d.created_at,
        updated_at=d.updated_at,
    )


async def get_dataset_scoped(
    dataset_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Dataset:
    return await load_dataset_scoped(db, request, dataset_id, PERM_READ)


async def get_dataset_scoped_write(
    dataset_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Dataset:
    row = await get_dataset_scoped(dataset_id, request, db)
    return await require_dataset_write(db, request, row)


async def get_dataset_scoped_manage(
    dataset_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Dataset:
    row = await get_dataset_scoped(dataset_id, request, db)
    return await require_dataset_manage(db, request, row)


@router.get(
    "/from-source/{data_source_id}",
    response_model=list[TableInfo],
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def list_tables_from_source(
    data_source_id: str,
    db: AsyncSession = Depends(get_db),
):
    """List a source's tables — a **read**, and the pattern says so.

    It used to require `data:write`, which left a reader unable to see what a source offers (and
    contradicted `GET /api/datasets/*` in the permission patterns, which grants it to `data:read`).
    Names only; registering one still needs `data:write`.
    """
    ds = await db.get(DataSource, data_source_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Data source not found")
    if ds.kind != "postgresql":
        raise HTTPException(
            status_code=400,
            detail="Listing tables is only supported for PostgreSQL data sources",
        )
    def list_tables() -> list[tuple[str, str]]:
        engine = pg_engine_for_datasource(ds)
        try:
            with engine.connect() as conn:
                result = conn.execute(
                    text("""
                    SELECT table_schema, table_name
                    FROM information_schema.tables
                    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
                      AND table_type = 'BASE TABLE'
                    ORDER BY table_schema, table_name
                    """)
                )
                return [(str(r[0]), str(r[1])) for r in result.fetchall()]
        finally:
            engine.dispose()

    try:
        rows = await asyncio.to_thread(list_tables)
        return [TableInfo(schema_name=schema, table_name=table) for schema, table in rows]
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to list tables: {e}") from e


@router.get("", response_model=DatasetListResponse, dependencies=[Depends(require_any_permission(*_DATASET_VIEW))])
async def list_datasets(
    request: Request,
    data_source_id: str | None = None,
    kind: str | None = Query(None, pattern="^(table|file)$"),
    search: str | None = None,
    domain: str | None = None,
    tag: str | None = None,
    limit: int | None = Query(None, ge=1, le=MAX_PAGE_SIZE),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """List datasets, filtered by source / domain / tag / text; paginate with `limit`/`offset`.

    `tag` is a JSONB containment match, so one tag narrows to the datasets that carry it."""
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    acl_filters, empty = await readable_id_filter(
        db, p, sub if isinstance(sub, str) else None, RT_DATASET, Dataset.id
    )
    if empty:
        return DatasetListResponse(items=[], total=0)

    conditions = list(acl_filters)
    if data_source_id:
        conditions.append(Dataset.data_source_id == data_source_id)
    if kind:
        conditions.append(Dataset.kind == kind)
    if domain:
        conditions.append(Dataset.domain == domain)
    if tag:
        # JSONB containment: a tag is one member of the dataset's `tags` array.
        conditions.append(Dataset.tags.contains([tag]))
    if search and search.strip():
        like = f"%{search.strip()}%"
        conditions.append(
            or_(
                Dataset.display_name.ilike(like),
                Dataset.schema_name.ilike(like),
                Dataset.table_name.ilike(like),
                Dataset.description.ilike(like),
                # A tag is a name people search by; casting is enough for a small array.
                cast(Dataset.tags, String).ilike(like),
            )
        )

    count_query = select(func.count()).select_from(Dataset)
    if conditions:
        count_query = count_query.where(*conditions)
    total = int((await db.execute(count_query)).scalar_one())

    query = select(Dataset).order_by(Dataset.created_at.desc())
    if conditions:
        query = query.where(*conditions)
    query = query.offset(offset)
    if limit is not None:
        query = query.limit(limit)
    items = list((await db.execute(query)).scalars().all())

    ds_ids = {d.data_source_id for d in items}
    ds_map = {}
    if ds_ids:
        ds_result = await db.execute(select(DataSource).where(DataSource.id.in_(ds_ids)))
        for ds in ds_result.scalars().all():
            ds_map[ds.id] = ds.name
    return DatasetListResponse(
        items=[_dataset_response(d, ds_map.get(d.data_source_id)) for d in items],
        total=total,
    )


@router.post("", response_model=DatasetResponse, status_code=201, dependencies=[Depends(require_permission(PERM_DATA_WRITE))])
async def create_dataset(
    request: Request,
    body: DatasetCreate,
    db: AsyncSession = Depends(get_db),
):
    """Create a dataset. A file dataset gets the built-in object-storage source instead."""
    if body.kind == "file":
        p = request.state.openkms_jwt_payload
        sub = p.get("sub")
        uname = p.get("preferred_username") or p.get("name")
        if not body.display_name:
            raise HTTPException(status_code=400, detail="A file dataset needs a display name.")
        dataset = await create_file_dataset(
            db,
            display_name=body.display_name,
            description=body.description,
            owner_sub=sub if isinstance(sub, str) else None,
            owner_name=str(uname)[:256] if isinstance(uname, str) and uname.strip() else None,
            domain=body.domain,
            tags=body.tags,
        )
        if isinstance(sub, str):
            await bootstrap_owner_acl(db, RT_DATASET, dataset.id, sub)
            await db.commit()
        return _dataset_response(dataset, "Object Storage")
    if not body.data_source_id or not body.schema_name or not body.table_name:
        raise HTTPException(
            status_code=400, detail="A table dataset needs a data source, schema and table."
        )
    ds = await db.get(DataSource, body.data_source_id)
    if not ds:
        raise HTTPException(status_code=400, detail="Data source not found")
    # PostgreSQL sources back datasets. Only sources explicitly tagged `ontology`
    # (the graph layer) are excluded; untagged sources are data-capable.
    if ds.kind != "postgresql" or ds.layer == "ontology":
        raise HTTPException(
            status_code=400, detail="Pick a PostgreSQL data source (not tagged ontology)."
        )
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    uname = p.get("preferred_username") or p.get("name")
    dataset = Dataset(
        id=str(uuid.uuid4()),
        data_source_id=body.data_source_id,
        schema_name=body.schema_name,
        table_name=body.table_name,
        display_name=body.display_name,
        description=body.description,
        owner_sub=sub if isinstance(sub, str) else None,
        domain=body.domain,
        tags=body.tags,
        business_definition=body.business_definition,
        sensitivity=body.sensitivity,
        primary_key_columns=body.primary_key_columns,
        unique_keys=body.unique_keys or [],
        ai_context=body.ai_context,
        is_editable=body.is_editable,
        created_by=sub if isinstance(sub, str) else None,
        created_by_name=str(uname)[:256] if isinstance(uname, str) and uname.strip() else None,
    )
    db.add(dataset)
    await db.flush()
    if isinstance(sub, str):
        await bootstrap_owner_acl(db, RT_DATASET, dataset.id, sub)
    await db.commit()
    await db.refresh(dataset)
    return _dataset_response(dataset, ds.name)


@router.post(
    "/{dataset_id}/aggregate",
    response_model=DatasetSummaryResponse,
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def summarise_dataset(
    request: Request,
    body: DatasetSummaryQuery,
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Group and aggregate this dataset's table — read-only, capped and timed.

    The dataset-side answer to "turnover by month": the same filters as the grid, a whitelisted
    aggregate list, and the model query's response shape. A failure is classified like the others
    (`kind`: `request` for a bad column/aggregate, `data` for what the source refused).
    """
    _reject_file_dataset(dataset, "Aggregating")
    try:
        summary = await query_dataset_summary(
            db,
            dataset.id,
            group_by=[g if isinstance(g, str) else g.model_dump() for g in body.group_by],
            aggregates=[a.model_dump() for a in body.aggregates],
            filters=[f.model_dump() for f in body.filters],
            order_by=[o.model_dump() for o in body.order_by],
            limit=body.limit,
            offset=body.offset,
        )
    except (QueryError, RowFilterError) as exc:
        raise HTTPException(status_code=400, detail=query_failure_detail(request, exc.failure)) from exc
    return DatasetSummaryResponse(
        sql=summary.sql,
        columns=summary.columns,
        rows=summary.rows,
        row_count=summary.row_count,
        capped=summary.capped,
        duration_ms=summary.duration_ms,
    )


@router.post(
    "/{dataset_id}/rows/query",
    response_model=DatasetRowsResponse,
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def query_dataset_rows_endpoint(
    request: Request,
    body: DatasetRowsQuery,
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Browse this dataset's table: filters + sort + paging, read-only and capped.

    Failures are classified like the query API's (`kind`: `request` for a bad filter, `data` for
    what the source refused), so the grid explains them instead of echoing a driver error.
    """
    try:
        page = await query_dataset_rows(
            db,
            dataset.id,
            filters=[f.model_dump() for f in body.filters],
            sort=body.sort,
            order=body.order,
            after=body.after,
            limit=body.limit,
            offset=body.offset,
        )
    except (QueryError, RowFilterError) as exc:
        raise HTTPException(status_code=400, detail=query_failure_detail(request, exc.failure)) from exc
    return DatasetRowsResponse(
        columns=page.columns,
        rows=page.rows,
        total=page.total,
        total_kind=page.total_kind,
        limit=body.limit,
        offset=body.offset,
        next_after=page.next_after,
        capped=page.capped,
    )


@router.get(
    "/{dataset_id}/metadata",
    response_model=list[ColumnMetadata],
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def get_dataset_metadata(
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Fetch column metadata from the dataset table (PostgreSQL only)."""
    ds = await db.get(DataSource, dataset.data_source_id)
    if not ds or ds.kind != "postgresql":
        raise HTTPException(status_code=400, detail="Metadata only supported for PostgreSQL sources")
    schema, table = dataset.schema_name, dataset.table_name
    if not is_valid_identifier(schema) or not is_valid_identifier(table):
        raise HTTPException(status_code=400, detail="Invalid schema or table name")
    def read_columns():
        engine = pg_engine_for_datasource(ds)
        try:
            with engine.connect() as conn:
                result = conn.execute(
                    text("""
                    SELECT column_name, data_type, udt_name, is_nullable, ordinal_position
                    FROM information_schema.columns
                    WHERE table_schema = :schema AND table_name = :table
                    ORDER BY ordinal_position
                    """),
                    {"schema": schema, "table": table},
                )
                return result.fetchall()
        finally:
            engine.dispose()

    try:
        rows = await asyncio.to_thread(read_columns)
        annotations = await annotation_map(db, dataset.id)
        out: list[ColumnMetadata] = []
        for r in rows:
            source_type = normalize_postgresql_column_type(str(r[1]), str(r[2] or ""))
            ontology_type = map_source_type_to_ontology(ds.kind, source_type)
            time_format = getattr(annotations.get(str(r[0])), "time_format", None)
            # The column's own role, with no model in the picture: a model can only opt out later.
            is_time, period_kind = resolve_time_role(
                datatype=ontology_type, time_format=time_format
            )
            out.append(
                ColumnMetadata(
                    column_name=r[0],
                    data_type=source_type,
                    ontology_type=ontology_type,
                    is_nullable=r[3] == "YES",
                    ordinal_position=r[4],
                    description=getattr(annotations.get(str(r[0])), "description", None),
                    time_format=time_format,
                    is_time=is_time,
                    period_kind=period_kind if is_time else None,
                )
            )
        try:
            if await snapshot_schema_if_changed(db, dataset, [c.model_dump() for c in out]):
                await db.commit()
        except SQLAlchemyError:  # snapshotting must not break metadata reads
            pass
        return out
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to fetch metadata: {e}") from e


@router.put(
    "/{dataset_id}/columns/{column_name}",
    dependencies=[Depends(require_permission(PERM_DATA_WRITE))],
)
async def update_column_description(
    column_name: str,
    request: Request,
    body: ColumnDescriptionUpdate,
    dataset: Dataset = Depends(get_dataset_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    """Set a physical column's annotations: its description and the format its value reads as time.

    `time_format` is what says a text column holds periods (`%G-W%V` → week); the calendar granularity is
    derived from it, never stored beside it.
    """
    p = request.state.openkms_jwt_payload
    uname = p.get("preferred_username") or p.get("name")
    provided = body.model_dump(exclude_unset=True)
    try:
        await set_annotation(
            db,
            dataset,
            column_name,
            description=body.description,
            time_format=body.time_format,
            update_description="description" in provided,
            update_time_format="time_format" in provided,
            sub=p.get("sub") if isinstance(p.get("sub"), str) else None,
            uname=str(uname)[:256] if isinstance(uname, str) and uname.strip() else None,
        )
    except ColumnError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    is_time, kind = resolve_time_role(
        datatype=None, time_format=body.time_format, field_dimension=None
    )
    return {
        "column_name": column_name,
        "description": body.description,
        "time_format": body.time_format,
        "period_kind": kind if is_time else None,
    }


@router.get(
    "/facets",
    response_model=DatasetFacetsResponse,
    dependencies=[Depends(require_any_permission(PERM_DATA_READ))],
)
async def dataset_facets(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """The filter values the reader can see, with counts.

    One query for the readable datasets, counted in Python: a catalog is tens or hundreds of rows, and
    `jsonb_array_elements_text … GROUP BY` here would buy nothing but a harder query to read. Revisit when
    a deployment reaches thousands — the shapes do not change, only where they are counted. Declared
    before `/{dataset_id}`, or "facets" would be read as a dataset id.
    """
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    acl_filters, empty = await readable_id_filter(
        db, p, sub if isinstance(sub, str) else None, RT_DATASET, Dataset.id
    )
    if empty:
        return DatasetFacetsResponse(domains=[], tags=[], sources=[])

    rows = (
        await db.execute(
            select(Dataset.domain, Dataset.tags, Dataset.data_source_id).where(*acl_filters)
        )
    ).all()

    domains: Counter[str] = Counter()
    tags: Counter[str] = Counter()
    sources: Counter[str] = Counter()
    for domain, raw_tags, data_source_id in rows:
        if domain:
            domains[domain] += 1
        for tag in raw_tags or []:
            if isinstance(tag, str) and tag:
                tags[tag] += 1
        if data_source_id:
            sources[data_source_id] += 1

    def facets(counter: Counter[str]) -> list[DatasetFacet]:
        return sorted(
            (DatasetFacet(value=value, count=count) for value, count in counter.items()),
            key=lambda facet: (-facet.count, facet.value),
        )

    return DatasetFacetsResponse(domains=facets(domains), tags=facets(tags), sources=facets(sources))


@router.get("/{dataset_id}", response_model=DatasetResponse, dependencies=[Depends(require_any_permission(*_DATASET_VIEW))])
async def get_dataset(
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Get a dataset by ID."""
    ds = await db.get(DataSource, dataset.data_source_id)
    return _dataset_response(dataset, ds.name if ds else None)


@router.put("/{dataset_id}", response_model=DatasetResponse, dependencies=[Depends(require_permission(PERM_DATA_WRITE))])
async def update_dataset(
    body: DatasetUpdate,
    dataset: Dataset = Depends(get_dataset_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    """Update a dataset."""
    update_data = body.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(dataset, field, value)
    await db.flush()
    await db.refresh(dataset)
    ds = await db.get(DataSource, dataset.data_source_id)
    return _dataset_response(dataset, ds.name if ds else None)


@router.delete("/{dataset_id}", status_code=204, dependencies=[Depends(require_permission(PERM_DATA_WRITE))])
async def delete_dataset(
    dataset: Dataset = Depends(get_dataset_scoped_manage),
    db: AsyncSession = Depends(get_db),
):
    """Delete a dataset. A file dataset takes its stored objects with it.

    Leaving the parquet files behind would grow the bucket forever with no catalog entry pointing at
    them, which is the one thing worse than not deleting at all.
    """
    if (dataset.kind or "table") == "file":
        from app.services.platform.storage import STORAGE_ERRORS, delete_objects_by_prefix

        try:
            delete_objects_by_prefix(f"datasets/{dataset.id}/")
        except STORAGE_ERRORS as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Could not clear stored files for this dataset: {type(exc).__name__}: {exc}",
            ) from exc
    invalidate_columns(
        data_source_id=dataset.data_source_id,
        schema_name=dataset.schema_name,
        table_name=dataset.table_name,
    )
    await db.delete(dataset)


@router.get(
    "/{dataset_id}/profile",
    response_model=DatasetProfileResponse,
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def get_dataset_profile(
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Return the last computed profile (empty if never profiled)."""
    row = (
        await db.execute(select(DatasetProfile).where(DatasetProfile.dataset_id == dataset.id))
    ).scalar_one_or_none()
    return DatasetProfileResponse(
        dataset_id=dataset.id,
        row_count=row.row_count if row else None,
        column_stats=(row.column_stats if row and row.column_stats else []),
        computed_at=row.computed_at if row else None,
    )


@router.post(
    "/{dataset_id}/profile",
    response_model=DatasetProfileResponse,
    dependencies=[Depends(require_permission(PERM_DATA_WRITE))],
)
async def refresh_dataset_profile(
    dataset: Dataset = Depends(get_dataset_scoped_write),
    db: AsyncSession = Depends(get_db),
):
    """Scan the backing table and refresh the stored profile."""
    try:
        total, stats = await compute_profile(db, dataset)
    except ProfileError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    row = await store_profile(db, dataset, total, stats)
    await db.commit()
    await db.refresh(row)
    return DatasetProfileResponse(
        dataset_id=dataset.id,
        row_count=row.row_count,
        column_stats=row.column_stats or [],
        computed_at=row.computed_at,
    )


@router.get(
    "/{dataset_id}/model-fields",
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def list_dataset_model_fields(
    dataset_id: str,
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """How this dataset's columns appear as fields in semantic models.

    A column's time role is a *field* property, so the columns page cannot answer "is this a time
    dimension?" from the column metadata alone — it has to ask the models that use the dataset.
    """
    annotations = {
        row.column_name: row
        for row in (
            await db.execute(select(DatasetColumn).where(DatasetColumn.dataset_id == dataset.id))
        ).scalars().all()
    }
    rows = (
        await db.execute(
            select(SemanticModelField, SemanticModel)
            .join(SemanticModel, SemanticModel.id == SemanticModelField.semantic_model_id)
            .where(SemanticModelField.dataset_id == dataset.id)
            .order_by(SemanticModel.name, SemanticModelField.name)
        )
    ).all()
    out = []
    for field, model in rows:
        annotation = annotations.get(field.column_name or "")
        time_format = annotation.time_format if annotation else None
        is_time, kind = resolve_time_role(
            datatype=field.datatype,
            time_format=time_format,
            field_dimension=field.dimension,
        )
        out.append(
            {
                "model_id": model.id,
                "model_name": model.name,
                "field_name": field.name,
                "column_name": field.column_name,
                "datatype": field.datatype,
                "time_format": time_format,
                "is_time": is_time,
                "period_kind": kind if is_time else None,
                "overridden": (field.dimension or {}).get("is_time") is False,
            }
        )
    return out


@router.get(
    "/{dataset_id}/schema-history",
    response_model=list[SchemaSnapshotResponse],
    dependencies=[Depends(require_any_permission(*_DATASET_VIEW))],
)
async def get_schema_history(
    dataset: Dataset = Depends(get_dataset_scoped),
    db: AsyncSession = Depends(get_db),
):
    """List captured schema snapshots (newest first)."""
    rows = await list_schema_history(db, dataset.id)
    return [
        SchemaSnapshotResponse(
            id=r.id, dataset_id=r.dataset_id, columns=r.columns or [], captured_at=r.captured_at
        )
        for r in rows
    ]

