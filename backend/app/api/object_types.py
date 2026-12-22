"""Object types API (admin CRUD + user read)."""
import asyncio
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_any_permission, require_auth
from app.services.identity.permissions.permission_catalog import (
    PERM_CONSOLE_OBJECT_TYPES,
    PERM_ONTOLOGY_READ,
    PERM_ONTOLOGY_WRITE,
)
from app.services.catalog.datasets.dataset_tables import (
    dataset_display_name,
    fetch_dataset_rows,
    get_dataset_row_count,
)
from app.database import get_db
from app.services.identity.acl.data_resource_policy import object_type_visible
from app.services.identity.acl.data_scope import bootstrap_owner_acl
from app.services.ontology_manager.ontology_type_scope import require_object_type_permission
from app.services.identity.acl.resource_acl_constants import PERM_READ, PERM_WRITE, RT_OBJECT_TYPE
from app.models.data_source import DataSource
from app.models.dataset import Dataset
from app.models.link_instance import LinkInstance
from app.services.platform.neo4j_async import (
    NEO4J_ERRORS,
    neo4j_driver_available,
    open_neo4j_driver,
    run_with_neo4j_driver,
)
from app.models.object_instance import ObjectInstance
from app.models.ontology_function import OntologyActionLog, OntologyActionType
from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.services.ontology_manager.api_names import ApiNameError, resolve_api_name
from app.models.dataset_column import DatasetColumn
from app.services.catalog.semantic.time_role import resolve_time_role
from app.services.ontology_manager.object_query import (
    METRICS,
    QueryError as ObjectQueryError,
    parse_filters as parse_object_filters,
    parse_sort as parse_object_sort,
    where_clause as object_where_clause,
)
from app.services.object_explorer.object_visibility import object_scope_filters
from app.services.ontology_manager.object_neo4j_store import (
    aggregate_object_set,
    query_object_set,
)
from app.services.ontology_manager.query_filters import parse_prop_filters
from app.services.ontology_manager import object_search
from app.services.ontology_manager.search_query import SearchSyntaxError
from app.services.ontology_manager.searchable import search_fields, searchable_properties
from app.services.ontology_manager.object_neo4j_store import (
    decode_object_id,
    fetch_object_from_neo4j,
    links_between_objects,
    neighbours_of_object,
    shortest_path_between,
    walk_objects,
    graph_property_keys,
    get_first_neo4j_datasource,
    merge_object_row_to_neo4j,
    link_rel_type,
    object_label,
    prune_object_nodes,
    prune_refused_reason,
    query_neo4j_nodes,
    encode_object_id,
    resolve_id_properties,
    resolve_neo4j_id_columns_for_row,
    resolve_write_id_columns,
    instance_row_for_neo4j,
    sync_queue_ids_to_neo4j,
)
from app.schemas.ontology import (
    LinkedObjectResponse,
    ObjectInstanceCreate,
    ObjectInstanceListResponse,
    ObjectInstanceResponse,
    ObjectInstanceUpdate,
    ObjectLinkBetweenEdge,
    ObjectLinkGroupResponse,
    ObjectLinksBetweenRequest,
    ObjectLinksBetweenResponse,
    ObjectPathLink,
    ObjectPathNode,
    ObjectPathResponse,
    ObjectRef,
    ObjectWalkEdge,
    ObjectWalkNode,
    ObjectWalkRequest,
    ObjectWalkResponse,
    ObjectActionLogEntry,
    ObjectActionLogResponse,
    ObjectSearchRequest,
    ObjectSearchResponse,
    UndeclaredPropertiesResponse,
    ObjectLinksResponse,
    ObjectTypeCreate,
    ObjectTypeListResponse,
    ObjectTypeResponse,
    ObjectTypeUpdate,
)
from app.services.identity.actor import display_name, subject
from app.services.ontology_manager.inheritance import (
    InheritanceError,
    children_of,
    descendant_ids,
    expanded_labels,
    parents_of,
    set_parents,
)

router = APIRouter(
    prefix="/object-types",
    tags=["object-types"],
    dependencies=[Depends(require_auth)],
)


async def _require_object_type_read(request: Request, db: AsyncSession, object_type_id: str) -> None:
    await require_object_type_permission(request, db, object_type_id, PERM_READ)


async def _require_object_type_write(request: Request, db: AsyncSession, object_type_id: str) -> None:
    await require_object_type_permission(request, db, object_type_id, PERM_WRITE)


class IndexToNeo4jRequest(BaseModel):
    neo4j_data_source_id: str


class IndexToNeo4jResponse(BaseModel):
    object_types_indexed: int
    nodes_created: int
    #: Only non-zero when the request asked to prune (`?prune=true`).
    nodes_pruned: int = 0
    prune_skipped: str | None = None


class PurgeOntologyDataRequest(BaseModel):
    """Dangerous wipe of apply-queue rows and Neo4j nodes for one object type."""

    confirm: str
    neo4j_data_source_id: str | None = None
    """If omitted, uses the first Neo4j data source when any exist."""


class PurgeOntologyDataResponse(BaseModel):
    object_instances_deleted: int
    link_instances_deleted: int
    neo4j_nodes_deleted: int
    neo4j_relationships_deleted: int
    object_types_cleared: int
    link_types_cleared: int


def _purge_object_type_neo4j(session, obj_type: ObjectType) -> int:
    label = object_label(obj_type)
    count_row = session.run(f"MATCH (n:{label}) RETURN count(n) AS c").single()
    n = int(count_row["c"] or 0) if count_row else 0
    if n:
        session.run(f"MATCH (n:{label}) DETACH DELETE n")
    return n


async def _object_instance_count(db: AsyncSession, object_type_id: str) -> int:
    return (await db.execute(
        select(func.count()).select_from(ObjectInstance).where(
            ObjectInstance.object_type_id == object_type_id
        )
    )).scalar_one()


async def _resolve_instance_count(db: AsyncSession, obj_type: ObjectType) -> int:
    """Instance count: dataset row count when linked, else object_instances count."""
    if obj_type.dataset_id:
        return await get_dataset_row_count(db, obj_type.dataset_id)
    return await _object_instance_count(db, obj_type.id)


def _to_response(obj_type: ObjectType, instance_count: int, dataset_name: str | None = None) -> ObjectTypeResponse:
    props = [p if isinstance(p, dict) else p.model_dump() for p in (obj_type.properties or [])]
    if hasattr(obj_type, "_property_defs"):
        props = [p.model_dump() if hasattr(p, "model_dump") else p for p in obj_type.properties or []]
    return ObjectTypeResponse(
        id=obj_type.id,
        name=obj_type.name,
        api_name=getattr(obj_type, "api_name", None),
        neo4j_label=object_label(obj_type),
        description=obj_type.description,
        dataset_id=obj_type.dataset_id,
        dataset_name=dataset_name,
        key_properties=list(getattr(obj_type, "key_properties", None) or []),
        is_master_data=getattr(obj_type, "is_master_data", False),
        display_property=getattr(obj_type, "display_property", None),
        search_properties=list(getattr(obj_type, "search_properties", None) or []),
        is_hidden=bool(getattr(obj_type, "is_hidden", False)),
        properties=props,
        instance_count=instance_count,
        last_indexed_at=getattr(obj_type, "last_indexed_at", None),
        created_at=obj_type.created_at,
        updated_at=obj_type.updated_at,
    )


def _prop_defs_to_dicts(properties: list) -> list[dict]:
    return [p.model_dump() if hasattr(p, "model_dump") else p for p in properties]


# --- Admin CRUD ---

def _neo4j_node_count(driver, label: str) -> int:
    """Return count of nodes with the given label in Neo4j."""
    with driver.session() as session:
        result = session.run(f"MATCH (n:{label}) RETURN count(n) AS c")
        row = result.single()
        return row["c"] or 0


def _query_neo4j_nodes(
    driver,
    label: str,
    search: str | None,
    limit: int,
    offset: int,
    key_properties: list[str],
    prop_filters: dict[str, str] | None = None,
) -> tuple[list[dict], int]:
    return query_neo4j_nodes(
        driver, label, search, limit, offset, key_properties, prop_filters=prop_filters
    )

async def _neo4j_node_counts_for_types(ds: DataSource, obj_types: list[ObjectType]) -> dict[str, int | None]:
    """Return label -> count; None when count fails for that label."""

    def _run(driver) -> dict[str, int | None]:
        out: dict[str, int | None] = {}
        for obj_type in obj_types:
            label = object_label(obj_type)
            try:
                out[label] = _neo4j_node_count(driver, label)
            except NEO4J_ERRORS:
                out[label] = None
        return out

    return await run_with_neo4j_driver(ds, _run)


def _validate_property_refs(
    *,
    properties: list[dict],
    key_properties: list[str],
    display_property: str | None,
    search_properties: list[str] | None = None,
) -> None:
    """`key_properties` / `display_property` must name properties the type declares.

    An unknown name used to resolve silently to *another* column, so the list id and the
    Action `object_id` disagreed about what an object's identity is. When the type declares no
    properties at all the check is skipped — modeling an id before its schema is a legal order.
    """
    names = {p.get("name") for p in properties if isinstance(p, dict) and p.get("name")}
    if not names:
        return
    for ref in key_properties:
        if ref and ref.strip() and ref.strip() not in names:
            raise HTTPException(
                status_code=400,
                detail=f"key_properties entry {ref!r} is not a declared property of this object type",
            )
    for name in search_properties or []:
        if str(name).strip() and str(name).strip() not in names:
            raise HTTPException(
                status_code=400,
                detail=f"search_properties entry {name!r} is not a declared property of this object type",
            )
    ref = (display_property or "").strip()
    if ref and ref not in names:
        raise HTTPException(
            status_code=400,
            detail=f"display_property {ref!r} is not a declared property of this object type",
        )


async def _taken_api_names(db: AsyncSession, *, exclude_id: str | None = None) -> set[str]:
    """Every api_name already claimed — the set a new/claiming row must not collide with."""
    query = select(ObjectType.api_name).where(ObjectType.api_name.isnot(None))
    if exclude_id:
        query = query.where(ObjectType.id != exclude_id)
    return set((await db.execute(query)).scalars().all())


async def _reject_file_dataset(db: AsyncSession, dataset_id: str | None) -> None:
    """An object type needs a key, MERGE and write-back; a file snapshot has none of them."""
    if not dataset_id:
        return
    dataset = await db.get(Dataset, dataset_id)
    if dataset is not None and (dataset.kind or "table") == "file":
        raise HTTPException(
            status_code=400,
            detail=(
                "An object type cannot be backed by a file dataset: objects need a key to identify "
                "and write back, and a file snapshot is immutable."
            ),
        )


@router.get("", response_model=ObjectTypeListResponse)
async def list_object_types(
    request: Request,
    count_from_neo4j: bool = False,
    is_master_data: bool | None = None,
    include_hidden: bool = Query(False, description="Include types curated out of the explorer"),
    db: AsyncSession = Depends(get_db),
):
    """List object types.

    `count_from_neo4j` reads instance_count from the graph; `is_master_data` filters to master data.
    Hidden types are left out unless `include_hidden` — the ontology manager needs them, the explorer does not.
    """
    query = select(ObjectType).order_by(ObjectType.created_at.desc())
    if is_master_data is not None:
        query = query.where(ObjectType.is_master_data == is_master_data)
    if not include_hidden:
        query = query.where(ObjectType.is_hidden.is_(False))
    result = await db.execute(query)
    types = list(result.scalars().all())
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    if isinstance(sub, str):
        types = [t for t in types if await object_type_visible(db, p, sub, t)]
    neo4j_counts: dict[str, int | None] = {}
    if count_from_neo4j:
        neo4j_ds = await get_first_neo4j_datasource(db)
        if neo4j_ds:
            try:
                neo4j_counts = await _neo4j_node_counts_for_types(neo4j_ds, types)
            except ImportError:
                neo4j_counts = {}
    items = []
    for t in types:
        label = object_label(t)
        neo4j_count = neo4j_counts.get(label)
        if neo4j_count is not None:
            count = neo4j_count
        else:
            count = await _resolve_instance_count(db, t)
        ds_name = await dataset_display_name(db, t.dataset_id)
        items.append(_to_response(t, count, ds_name))
    return ObjectTypeListResponse(items=items, total=len(items))


@router.post("", response_model=ObjectTypeResponse, status_code=201)
async def create_object_type(
    body: ObjectTypeCreate,
    request: Request,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    """Create object type. Admin only."""
    existing = await db.execute(select(ObjectType).where(ObjectType.name == body.name))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Object type with this name already exists")
    props = _prop_defs_to_dicts(body.properties)
    key_properties = [k.strip() for k in body.key_properties if k and k.strip()]
    _validate_property_refs(
        properties=props,
        key_properties=key_properties,
        display_property=body.display_property,
        search_properties=body.search_properties or [],
    )
    # `api_name` is the frozen identifier code/Cypher use, and it doubles as the graph label:
    # both are assigned here, so renaming `name` later changes neither (see object_label).
    try:
        api_name = resolve_api_name(
            requested=body.api_name,
            display_name=body.name,
            taken=await _taken_api_names(db),
        )
    except ApiNameError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    label = api_name
    label_clash = (
        await db.execute(select(ObjectType).where(ObjectType.neo4j_label == label))
    ).scalars().first()
    if label_clash:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Graph label '{label}' is already used by object type "
                f"'{label_clash.name}' indexed before api_name existed. Pick another api_name."
            ),
        )
    await _reject_file_dataset(db, body.dataset_id)
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    obj_type = ObjectType(
        id=str(uuid.uuid4()),
        name=body.name,
        api_name=api_name,
        neo4j_label=label,
        description=body.description,
        dataset_id=body.dataset_id,
        key_properties=key_properties,
        is_master_data=body.is_master_data,
        display_property=body.display_property,
        search_properties=body.search_properties or None,
        is_hidden=body.is_hidden,
        properties=props,
        created_by=subject(p),
        created_by_name=display_name(p),
    )
    db.add(obj_type)
    await db.flush()
    if isinstance(sub, str):
        await bootstrap_owner_acl(db, RT_OBJECT_TYPE, obj_type.id, sub)
    await db.commit()
    await db.refresh(obj_type)
    count = await _resolve_instance_count(db, obj_type)
    ds_name = await dataset_display_name(db, obj_type.dataset_id)
    return _to_response(obj_type, count, ds_name)


@router.get("/{object_type_id}/family")
async def get_object_type_family(
    object_type_id: str,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE, PERM_ONTOLOGY_READ)),
    db: AsyncSession = Depends(get_db),
):
    """The type's parents, children and the labels a query has to match.

    One call rather than three: the type page renders all of it, and `labels` is what "this type" means
    to every reader that walks the hierarchy (an object list, a rule's scope).
    """
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    parents = await parents_of(db, object_type_id)
    children = await children_of(db, object_type_id)
    descendants = await descendant_ids(db, object_type_id)
    labels = await expanded_labels(db, object_type_id)
    return {
        "id": obj_type.id,
        "parents": [{"id": t.id, "name": t.name} for t in parents],
        "children": [{"id": t.id, "name": t.name} for t in children],
        "descendant_ids": descendants,
        "labels": labels,
    }


@router.put("/{object_type_id}/parents")
async def replace_object_type_parents(
    object_type_id: str,
    body: dict,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    """Set this type's parents: `{parents: [type_id, …]}`. Cycles and depth are refused with 400."""
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    parent_ids = body.get("parents")
    if not isinstance(parent_ids, list) or not all(isinstance(p, str) for p in parent_ids):
        raise HTTPException(status_code=422, detail="parents must be a list of object type ids")
    try:
        parents = await set_parents(db, object_type_id, parent_ids)
    except InheritanceError as exc:
        await db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    await db.commit()
    return {
        "parents": [{"id": t.id, "name": t.name} for t in parents],
        "labels": await expanded_labels(db, object_type_id),
    }


@router.get("/{object_type_id}", response_model=ObjectTypeResponse)
async def get_object_type(
    object_type_id: str,
    request: Request,
    count_from_neo4j: bool = False,
    db: AsyncSession = Depends(get_db),
):
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    if isinstance(sub, str) and not await object_type_visible(db, p, sub, obj_type):
        raise HTTPException(status_code=404, detail="Object type not found")
    if count_from_neo4j:
        neo4j_ds = await get_first_neo4j_datasource(db)
        if neo4j_ds:
            try:
                label = object_label(obj_type)
                counts = await _neo4j_node_counts_for_types(neo4j_ds, [obj_type])
                neo4j_count = counts.get(label)
                if neo4j_count is not None:
                    ds_name = await dataset_display_name(db, obj_type.dataset_id)
                    return _to_response(obj_type, neo4j_count, ds_name)
            except NEO4J_ERRORS:
                pass
    count = await _resolve_instance_count(db, obj_type)
    ds_name = await dataset_display_name(db, obj_type.dataset_id)
    return _to_response(obj_type, count, ds_name)


@router.put("/{object_type_id}", response_model=ObjectTypeResponse)
async def update_object_type(
    object_type_id: str,
    body: ObjectTypeUpdate,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    """Update object type. Admin only."""
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    if body.name is not None:
        existing = await db.execute(
            select(ObjectType).where(ObjectType.name == body.name, ObjectType.id != object_type_id)
        )
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="Object type with this name already exists")
        # `neo4j_label` stays as it was — a rename is a display change, not a re-index.
        obj_type.name = body.name
    if body.api_name is not None and body.api_name.strip():
        if obj_type.api_name:
            raise HTTPException(
                status_code=400,
                detail=(
                    "api_name is fixed at creation — published Functions call this type by it. "
                    "Rename the display name instead."
                ),
            )
        try:
            # Claiming one for a row created before the column existed. The graph label stays
            # where the data already is, so this is not a re-index either.
            obj_type.api_name = resolve_api_name(
                requested=body.api_name,
                display_name=obj_type.name,
                taken=await _taken_api_names(db, exclude_id=object_type_id),
            )
        except ApiNameError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
    if body.key_properties is not None:
        obj_type.key_properties = [k.strip() for k in body.key_properties if k and k.strip()]
    if body.description is not None:
        obj_type.description = body.description
    if body.dataset_id is not None:
        await _reject_file_dataset(db, body.dataset_id)
        obj_type.dataset_id = body.dataset_id
    if body.is_master_data is not None:
        obj_type.is_master_data = body.is_master_data
    if body.display_property is not None:
        obj_type.display_property = body.display_property.strip() or None
    if body.search_properties is not None:
        obj_type.search_properties = [
            name.strip() for name in body.search_properties if name and name.strip()
        ] or None
    if body.is_hidden is not None:
        obj_type.is_hidden = body.is_hidden
    if body.properties is not None:
        obj_type.properties = _prop_defs_to_dicts(body.properties)
    _validate_property_refs(
        properties=[p for p in (obj_type.properties or []) if isinstance(p, dict)],
        key_properties=list(getattr(obj_type, "key_properties", None) or []),
        display_property=obj_type.display_property,
        search_properties=list(getattr(obj_type, "search_properties", None) or []),
    )
    await db.flush()
    await db.refresh(obj_type)
    count = await _resolve_instance_count(db, obj_type)
    ds_name = await dataset_display_name(db, obj_type.dataset_id)
    return _to_response(obj_type, count, ds_name)


@router.delete("/{object_type_id}", status_code=204)
async def delete_object_type(
    object_type_id: str,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    """Delete object type. Admin only. Cascades to instances."""
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    await db.delete(obj_type)


@router.get("/{object_type_id}/properties/from-graph", response_model=UndeclaredPropertiesResponse)
async def preview_undeclared_properties(
    object_type_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Which properties the graph holds that this type does not declare.

    A type that declares three of its eleven keys is partly unusable (a chart can only use a declared property) and one
    that declares none cannot be charted at all. `WeeklyForecast` was exactly that: 9,720 objects, 0 declared. This is the
    read that lets the page say so before anyone tries to build a chart on it.
    """
    await _require_object_type_read(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="Ontology objects are read from the graph.")
    try:
        keys = await run_with_neo4j_driver(
            neo4j_ds, lambda driver: graph_property_keys(driver, object_label(obj_type))
        )
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
    declared = {
        str(prop["name"])
        for prop in (obj_type.properties or [])
        if isinstance(prop, dict) and prop.get("name")
    }
    missing = sorted(name for name in keys if not name.startswith("_") and name not in declared)
    return UndeclaredPropertiesResponse(
        declared=sorted(declared), in_graph=sorted(name for name in keys if not name.startswith("_")),
        missing=missing,
    )


@router.post("/{object_type_id}/properties/from-graph", response_model=ObjectTypeResponse)
async def declare_properties_from_graph(
    object_type_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
):
    """Add the properties the graph actually holds to this type's declaration.

    A chart can only use a declared property, so a type that declares three of its eleven keys is partly unusable —
    and one that declares none cannot be charted at all. The graph is the read path, so it is the honest source for
    "which properties exist"; this endpoint appends what is missing and never removes (a type that has not been
    indexed yet would otherwise lose everything).
    """
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="Ontology objects are read from the graph.")
    label = object_label(obj_type)
    try:
        keys = await run_with_neo4j_driver(neo4j_ds, lambda driver: graph_property_keys(driver, label))
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
    declared = [
        dict(prop)
        for prop in (obj_type.properties or [])
        if isinstance(prop, dict) and prop.get("name")
    ]
    known = {str(prop["name"]) for prop in declared}
    types = {
        "String": "string",
        "Long": "number",
        "Double": "number",
        "Boolean": "boolean",
        "List": "array",
        "Date": "date",
        "DateTime": "datetime",
    }
    added = []
    for name in sorted(keys):
        if name in known or name.startswith("_"):
            continue
        declared.append(
            {"name": name, "type": types.get(str(keys[name]), "string"), "required": False}
        )
        added.append(name)
    if added:
        obj_type.properties = declared
        await db.commit()
        await db.refresh(obj_type)
    return obj_type


async def _index_object_type_dataset_to_neo4j_session(
    db: AsyncSession,
    session,
    obj_type: ObjectType,
) -> tuple[int, str | None, set]:
    """MERGE dataset rows for one object type. Returns (created, key columns, ids written).

    The id set is what `prune` keeps: everything else under the label is stale.
    """
    if not obj_type.dataset_id:
        return 0, None, set()
    nodes_created = 0
    keep: set = set()
    columns: list[str] | None = None
    label = object_label(obj_type)
    offset = 0
    batch_size = 1000
    while True:
        try:
            rows, total = await fetch_dataset_rows(db, obj_type.dataset_id, limit=batch_size, offset=offset)
        except Exception as e:
            raise HTTPException(
                status_code=502,
                detail=f"Failed to fetch dataset for {obj_type.name}: {e}",
            ) from e
        if not rows:
            break
        columns = resolve_neo4j_id_columns_for_row(obj_type, rows[0])

        def merge_batch(
            batch: list[dict], *, label: str = label, columns: list[str] = columns
        ) -> tuple[int, set]:
            created = 0
            written: set = set()
            for row in batch:
                created += merge_object_row_to_neo4j(session, label, columns, row)
                values = [row.get(column) for column in columns]
                if all(value is not None for value in values):
                    written.add(encode_object_id(values))
            return created, written

        created, written = await asyncio.to_thread(merge_batch, rows)
        nodes_created += created
        keep.update(written)
        offset += len(rows)
        if offset >= total:
            break
    return nodes_created, columns, keep


async def _index_object_type_instances_to_neo4j_session(
    db: AsyncSession,
    session,
    obj_type: ObjectType,
) -> tuple[int, list[str], set]:
    """MERGE rows from object_instances (same MERGE rules as dataset rows)."""
    label = object_label(obj_type)
    keep: set = set()
    offset = 0
    batch_size = 1000
    nodes_created = 0
    while True:
        result = await db.execute(
            select(ObjectInstance)
            .where(ObjectInstance.object_type_id == obj_type.id)
            .order_by(ObjectInstance.id)
            .offset(offset)
            .limit(batch_size)
        )
        instances = result.scalars().all()
        if not instances:
            break
        columns = resolve_write_id_columns(obj_type)
        rows = [instance_row_for_neo4j(obj_type, inst) for inst in instances]

        def merge_batch(
            batch: list[dict], ids: list[str], *, label: str = label, columns: list[str] = columns
        ) -> int:
            return sum(
                merge_object_row_to_neo4j(session, label, columns, row)
                for row, _ in zip(batch, ids, strict=True)
            )

        nodes_created += await asyncio.to_thread(merge_batch, rows, [inst.id for inst in instances])
        keep.update(inst.id for inst in instances)
        offset += len(instances)
        if len(instances) < batch_size:
            break
    return nodes_created, columns, keep


async def _open_neo4j_driver_for_index(body: IndexToNeo4jRequest, db: AsyncSession):
    """Return connected Neo4j driver for the given data source id, or raise HTTPException."""
    neo4j_ds = await db.get(DataSource, body.neo4j_data_source_id)
    if not neo4j_ds:
        raise HTTPException(status_code=404, detail="Data source not found")
    if neo4j_ds.kind != "neo4j":
        raise HTTPException(status_code=400, detail="Target must be a Neo4j data source")
    if not neo4j_driver_available():
        raise HTTPException(
            status_code=501,
            detail="Neo4j driver not installed. pip install neo4j",
        )
    return open_neo4j_driver(neo4j_ds)


@router.post(
    "/{object_type_id}/purge-instances",
    response_model=PurgeOntologyDataResponse,
    dependencies=[Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE))],
)
async def purge_object_type_instances(
    object_type_id: str,
    body: PurgeOntologyDataRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Dangerous: clear queue rows for one object type and DETACH DELETE its Neo4j label."""
    await _require_object_type_write(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")

    expected = f"PURGE {obj_type.name}"
    if (body.confirm or "").strip() != expected:
        raise HTTPException(
            status_code=400,
            detail=f'Confirmation failed. Send confirm="{expected}"',
        )

    inst_ids = (
        await db.execute(
            select(ObjectInstance.id).where(ObjectInstance.object_type_id == object_type_id)
        )
    ).scalars().all()
    link_count = 0
    if inst_ids:
        link_count = (
            await db.execute(
                select(func.count())
                .select_from(LinkInstance)
                .where(
                    or_(
                        LinkInstance.source_object_id.in_(inst_ids),
                        LinkInstance.target_object_id.in_(inst_ids),
                    )
                )
            )
        ).scalar_one()
        await db.execute(
            LinkInstance.__table__.delete().where(
                or_(
                    LinkInstance.source_object_id.in_(inst_ids),
                    LinkInstance.target_object_id.in_(inst_ids),
                )
            )
        )
    obj_count = (
        await db.execute(
            select(func.count()).select_from(ObjectInstance).where(
                ObjectInstance.object_type_id == object_type_id
            )
        )
    ).scalar_one()
    await db.execute(
        ObjectInstance.__table__.delete().where(ObjectInstance.object_type_id == object_type_id)
    )
    await db.flush()

    nodes_deleted = 0
    neo4j_ds: DataSource | None = None
    if body.neo4j_data_source_id:
        neo4j_ds = await db.get(DataSource, body.neo4j_data_source_id)
        if not neo4j_ds or neo4j_ds.kind != "neo4j":
            raise HTTPException(status_code=400, detail="Invalid Neo4j data source")
    else:
        neo4j_ds = await get_first_neo4j_datasource(db)

    if neo4j_ds:
        if not neo4j_driver_available():
            raise HTTPException(
                status_code=501,
                detail="Neo4j driver not installed. pip install neo4j",
            )

        def _run(driver) -> int:
            with driver.session() as session:
                return _purge_object_type_neo4j(session, obj_type)

        try:
            nodes_deleted = await run_with_neo4j_driver(neo4j_ds, _run)
        except Exception as e:
            await db.rollback()
            raise HTTPException(status_code=502, detail=f"Queue cleared but Neo4j purge failed: {e}") from e

    return PurgeOntologyDataResponse(
        object_instances_deleted=int(obj_count or 0),
        link_instances_deleted=int(link_count or 0),
        neo4j_nodes_deleted=nodes_deleted,
        neo4j_relationships_deleted=0,
        object_types_cleared=1,
        link_types_cleared=0,
    )


@router.post(
    "/index-to-neo4j",
    response_model=IndexToNeo4jResponse,
    dependencies=[Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE))],
)
async def index_objects_to_neo4j(
    body: IndexToNeo4jRequest,
    prune: bool = Query(False, description="Delete nodes this run did not write (a mirror type)"),
    db: AsyncSession = Depends(get_db),
):
    """Index object types that have a linked dataset or queued instances to Neo4j.

    For types without a dataset this drains the ``object_instances`` apply queue
    (full MERGE of current queue rows). With ``prune=true`` it also deletes nodes whose source row
    is gone — the reason a removed holding stops answering queries. Admin only.
    """
    has_instances = exists().where(ObjectInstance.object_type_id == ObjectType.id)
    result = await db.execute(
        select(ObjectType)
        .where(or_(ObjectType.dataset_id.isnot(None), has_instances))
        .order_by(ObjectType.name)
    )
    obj_types = result.scalars().all()
    if not obj_types:
        return IndexToNeo4jResponse(object_types_indexed=0, nodes_created=0)
    driver = await _open_neo4j_driver_for_index(body, db)
    nodes_created = 0
    nodes_pruned = 0
    prune_skipped: str | None = None
    try:
        with driver.session() as session:
            for obj_type in obj_types:
                if obj_type.dataset_id:
                    created, columns, keep = await _index_object_type_dataset_to_neo4j_session(
                        db, session, obj_type
                    )
                else:
                    created, columns, keep = await _index_object_type_instances_to_neo4j_session(
                        db, session, obj_type
                    )
                nodes_created += created
                if prune and columns:
                    reason = prune_refused_reason(keep)
                    if reason:
                        prune_skipped = reason
                    else:
                        nodes_pruned += prune_object_nodes(
                            session,
                            label=object_label(obj_type),
                            columns=columns,
                            keep=keep,
                        )
    finally:
        driver.close()
    # The mirror just changed for every type in this run; their freshness moves with it.
    now = datetime.now(UTC)
    for obj_type in obj_types:
        obj_type.last_indexed_at = now
    await db.commit()
    return IndexToNeo4jResponse(
        object_types_indexed=len(obj_types),
        nodes_created=nodes_created,
        nodes_pruned=nodes_pruned,
        prune_skipped=prune_skipped,
    )


@router.post(
    "/{object_type_id}/index-to-neo4j",
    response_model=IndexToNeo4jResponse,
    dependencies=[Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE))],
)
async def index_one_object_type_to_neo4j(
    object_type_id: str,
    body: IndexToNeo4jRequest,
    prune: bool = Query(False, description="Delete nodes this run did not write (a mirror type)"),
    db: AsyncSession = Depends(get_db),
):
    """Index one object type to Neo4j from its linked dataset, or drain the
    object_instances apply queue when there is no dataset.

    ``prune=true`` also deletes nodes under this label that the source no longer has.
    """
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    if obj_type.dataset_id:
        pass
    else:
        inst_n = await _object_instance_count(db, object_type_id)
        if inst_n == 0:
            raise HTTPException(
                status_code=400,
                detail=(
                    "This object type has no linked dataset and no queued instances. "
                    "Link a dataset or create instances (Action/REST queue) before indexing."
                ),
            )
    driver = await _open_neo4j_driver_for_index(body, db)
    nodes_pruned = 0
    prune_skipped: str | None = None
    try:
        with driver.session() as session:
            if obj_type.dataset_id:
                nodes_created, columns, keep = await _index_object_type_dataset_to_neo4j_session(
                    db, session, obj_type
                )
            else:
                nodes_created, columns, keep = await _index_object_type_instances_to_neo4j_session(
                    db, session, obj_type
                )
            if prune:
                reason = prune_refused_reason(keep)
                if reason:
                    prune_skipped = reason
                else:
                    nodes_pruned = await asyncio.to_thread(
                        prune_object_nodes,
                        session,
                        label=object_label(obj_type),
                        columns=columns,
                        keep=keep,
                    )
    finally:
        driver.close()
    # The mirror just changed, so the "how fresh" answer changes with it.
    obj_type.last_indexed_at = datetime.now(UTC)
    await db.commit()
    return IndexToNeo4jResponse(
        object_types_indexed=1,
        nodes_created=nodes_created,
        nodes_pruned=nodes_pruned,
        prune_skipped=prune_skipped,
    )


# --- Object instances (nested under object type) ---

def _declared_properties(obj_type: ObjectType) -> set[str]:
    return {
        str(p.get("name"))
        for p in (obj_type.properties or [])
        if isinstance(p, dict) and p.get("name")
    }


async def _known_link_targets(
    db: AsyncSession, obj_type: ObjectType
) -> dict[str, ObjectType]:
    """`link api_name → the object type on the other side`, so a one-hop filter can be checked."""
    links = (
        await db.execute(
            select(LinkType).where(
                or_(
                    LinkType.source_object_type_id == obj_type.id,
                    LinkType.target_object_type_id == obj_type.id,
                )
            )
        )
    ).scalars().all()
    out: dict[str, ObjectType] = {}
    for link in links:
        other_id = (
            link.target_object_type_id
            if link.source_object_type_id == obj_type.id
            else link.source_object_type_id
        )
        other = await db.get(ObjectType, other_id)
        if other is None:
            continue
        for key in (link.api_name, link.id):
            if key:
                out[key] = other
    return out


def _check_property_names(
    *,
    obj_type: ObjectType,
    filters,
    sort,
    props: list[str] | None = None,
    link_targets: dict[str, ObjectType] | None = None,
) -> None:
    """A typo in a property name must not look like "no such data".

    The graph answers an unknown property with an empty set, which reads as "this type has nothing" — the same
    silent-wrongness shape as a stale mirror. Naming the property is cheap; the caller is told instead.
    """
    declared = _declared_properties(obj_type)
    unknown: list[str] = []
    for flt in filters:
        if not flt.via:
            if declared and flt.prop not in declared:
                unknown.append(flt.prop)
            continue
        other = (link_targets or {}).get(flt.via)
        if other is None:
            # `@missing:is_null` is a link this type does not have; the query builder would say the same, later.
            unknown.append(f"@{flt.via}")
            continue
        if not flt.prop:
            # A link-existence condition names the link and nothing on the other side.
            continue
        other_declared = _declared_properties(other)
        if other_declared and flt.prop not in other_declared:
            unknown.append(f"@{flt.via}/{flt.prop}")
    for key in sort or []:
        if declared and key.prop not in declared:
            unknown.append(key.prop)
    for name in props or []:
        via, _, name_only = name.lstrip("@").partition("/") if name.startswith("@") else ("", "", name)
        if via:
            other = (link_targets or {}).get(via)
            other_declared = _declared_properties(other) if other else set()
            if other_declared and name_only not in other_declared:
                unknown.append(name)
        elif declared and name_only not in declared:
            unknown.append(name_only)
    if unknown:
        raise HTTPException(
            status_code=400,
            detail=(
                f"unknown property: {', '.join(sorted(set(unknown)))} — "
                f"'{obj_type.name}' declares {', '.join(sorted(declared))}"
            ),
        )


async def _temporal_properties(db: AsyncSession, obj_type: ObjectType) -> set[str]:
    """Properties this type holds periods or dates in.

    A chart of a period is a **timeline**: its values have an order of their own, and ranking them by how many
    objects they hold scrambles the one reading a timeline exists for. The answer comes from the columns
    (`time_format`) and the declared property type, not from the property's name.
    """
    columns = {
        row.column_name: row
        for row in (
            await db.execute(
                select(DatasetColumn).where(DatasetColumn.dataset_id == obj_type.dataset_id)
            )
        ).scalars().all()
    } if obj_type.dataset_id else {}
    out: set[str] = set()
    for prop in obj_type.properties or []:
        if not isinstance(prop, dict) or not prop.get("name"):
            continue
        name = str(prop["name"])
        column = columns.get(name)
        is_time, _ = resolve_time_role(
            datatype=str(prop.get("type") or ""),
            time_format=column.time_format if column else None,
        )
        if is_time:
            out.add(name)
    return out


async def _object_link_info(db: AsyncSession, obj_type: ObjectType) -> dict[str, tuple[str, str]]:
    """`link api_name → (neo4j rel type, 'out'|'in')` for the links touching this type.

    Direction is expressed from the queried type's side: `out` when it is the link's source. That is all a
    one-hop filter needs, and it is what lets `f=@allocatesTo/cycle:eq:2026-W46` keep returning *distributors*.
    """
    links = (
        await db.execute(
            select(LinkType).where(
                or_(
                    LinkType.source_object_type_id == obj_type.id,
                    LinkType.target_object_type_id == obj_type.id,
                )
            )
        )
    ).scalars().all()
    info: dict[str, tuple[str, str]] = {}
    for link in links:
        direction = "out" if link.source_object_type_id == obj_type.id else "in"
        rel = link_rel_type(link)
        for key in (link.api_name, link.id):
            if key:
                info[key] = (rel, direction)
    return info


@router.get("/{object_type_id}/aggregate", dependencies=[Depends(require_auth)])
async def aggregate_objects(
    object_type_id: str,
    request: Request,
    prop: list[str] = Query(default=[]),
    f: list[str] = Query(default=[], description="<prop>:<op>:<value> or @<link>/<prop>:<op>:<value>"),
    search: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    buckets: int = Query(
        0,
        ge=0,
        le=40,
        description="Intervals for a numeric property; 0 or a text property means a value distribution",
    ),
    metric: str = Query("count", description="count | sum | avg | min | max of `measure` within each value"),
    measure: str | None = Query(None, description="The numeric property a non-count metric aggregates"),
    split: str | None = Query(None, description="A second property: the chart becomes a cross-tab"),
    compare_f: list[str] = Query(
        default=[],
        description="Conditions of a **second set** to compare against: the same chart, both numbers per value",
    ),
    compare_search: str | None = Query(None, description="Text search for that second set"),
    compare_all: bool = Query(
        False,
        description="Compare against every object of the type: a baseline with no conditions of its own",
    ),
    order: str = Query(
        "count-desc",
        description="count-desc | count-asc | value-asc | value-desc — how a listogram sorts its values",
    ),
    value_q: str | None = Query(
        None, description="keyword: keep only the property values that contain it"
    ),
    db: AsyncSession = Depends(get_db),
):
    """Property distributions over the current object set — one chart per `prop`.

    Charts are the way the exploration is driven, so they must aggregate the **same** set the table shows:
    same `search`, same `f`, same link filters. Two props in one request means one round trip for two charts.
    """
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    await _require_object_type_read(request, db, object_type_id)
    if not prop:
        raise HTTPException(status_code=400, detail="Pass at least one `prop` to aggregate")
    if metric not in METRICS:
        raise HTTPException(
            status_code=400, detail=f"unknown metric `{metric}`; one of {', '.join(METRICS)}"
        )
    if metric not in ("count", "linked", "unique") and not measure:
        raise HTTPException(status_code=400, detail=f"`{metric}` needs a `measure` property")
    try:
        filters = parse_object_filters(f, parse_prop_filters(request))
    except ObjectQueryError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    # The resource's row policy is part of the set, not a post-filter: charts and rows must agree.
    _check_property_names(
        obj_type=obj_type,
        filters=filters,
        sort=[],
        props=[*prop, *([measure] if measure else []), *([split] if split else [])],
        link_targets=await _known_link_targets(db, obj_type),
    )
    filters = [*await object_scope_filters(db, request, obj_type), *filters]
    link_info = await _object_link_info(db, obj_type)
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="Ontology objects are read from the graph.")
    label = object_label(obj_type)

    # Which charts are timelines: the queried type's own period properties, and a neighbour's through a link.
    temporal = await _temporal_properties(db, obj_type)
    link_targets = await _known_link_targets(db, obj_type)
    timeline: set[str] = set()
    for name in prop:
        bare = name[1:].partition("/") if name.startswith("@") else None
        if bare and bare[1]:
            other = link_targets.get(bare[0])
            if other and bare[1] in await _temporal_properties(db, other):
                timeline.add(name)
        elif name in temporal:
            timeline.add(name)

    search_subject = await search_fields(db, obj_type)

    def _run(driver):
        return [
            aggregate_object_set(
                driver,
                label,
                prop=name,
                search=search,
                filters=filters,
                link_info=link_info,
                search_fields=search_subject,
                limit=limit,
                buckets=buckets,
                metric=metric,
                measure=measure,
                split=split,
                # An empty condition list is a real baseline ("every object"), not "no comparison": the caller asked
                # for a comparison and said the other side has no conditions.
                compare_filters=(
                    parse_object_filters(compare_f, [])
                    if compare_f
                    else ([] if compare_all else None)
                ),
                compare_search=compare_search,
                chronological=name in timeline,
                order=order,
                value_q=value_q,
            )
            for name in prop
        ]

    try:
        charts = await run_with_neo4j_driver(neo4j_ds, _run)
    except ObjectQueryError as e:
        # A refused question is the caller's, not the graph's: it is raised while building the Cypher, inside the
        # worker, so it has to be caught here or it surfaces as a 500.
        raise HTTPException(status_code=400, detail=str(e)) from e
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
    return {"charts": charts}


@router.post("/search", response_model=ObjectSearchResponse)
async def search_objects(
    body: ObjectSearchRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Find objects of any type from one query: how many per type, and a sample of each.

    The exploration's search box asks one type. This is the home page's question — "where in the ontology is this
    thing?" — so it asks every indexable type (or the ones named), counts the matches and returns a few objects from
    each. Types with no matches are left out entirely; a type that matched fewer objects comes first, because the
    smallest group is the most specific answer to what was typed.
    """
    text = (body.q or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="q is required")
    per_type = min(max(body.per_type or object_search.DEFAULT_PER_TYPE, 1), object_search.MAX_PER_TYPE)

    statement = (
        select(ObjectType).where(ObjectType.is_hidden.is_(False)).order_by(ObjectType.name)
    )
    if body.type_ids:
        statement = statement.where(ObjectType.id.in_(body.type_ids))
    types = (await db.execute(statement)).scalars().all()
    types = types[: object_search.MAX_TYPES]
    # Reading a type is a permission: a type the caller cannot read is not searched, and never appears in a count.
    readable: list[ObjectType] = []
    for obj_type in types:
        try:
            await _require_object_type_read(request, db, obj_type.id)
        except HTTPException:
            continue
        readable.append(obj_type)
    if not readable:
        return ObjectSearchResponse(items=[])

    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="No ontology graph is configured")

    def _query(driver):
        found = []
        with driver.session() as session:
            for obj_type in readable:
                label = object_label(obj_type)
                props = searchable_properties(obj_type)
                # Rank over a few candidates, not over three arbitrary rows: the best matches are rarely the first
                # ones the graph hands back.
                fetch = max(per_type * 4, 12)
                cypher, params = object_search.sample_query(label, text, fetch, props)
                rows = []
                for record in session.run(cypher, **params):
                    node = record["n"]
                    if node is not None:
                        rows.append(dict(node))
                if not rows:
                    continue
                if len(rows) < fetch:
                    total = len(rows)
                else:
                    count_cypher, count_params = object_search.count_query(label, text, props)
                    record = session.run(count_cypher, **count_params).single()
                    total = int(record["total"]) if record else len(rows)
                found.append(
                    object_search.shape_type_result(
                        object_type_id=obj_type.id,
                        name=obj_type.name,
                        api_name=obj_type.api_name,
                        total=total,
                        rows=rows,
                        key_properties=resolve_id_properties(obj_type),
                        display_property=obj_type.display_property,
                        encode=encode_object_id,
                        text=text,
                        search_props=props,
                        per_type=per_type,
                    )
                )
        return found

    try:
        items = await run_with_neo4j_driver(neo4j_ds, _query)
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
    return ObjectSearchResponse(items=object_search.order_results(items))


@router.get("/{object_type_id}/objects", response_model=ObjectInstanceListResponse)
async def list_object_instances(
    object_type_id: str,
    request: Request,
    search: str | None = None,
    f: list[str] = Query(default=[], description="<prop>:<op>:<value> or @<link>/<prop>:<op>:<value>"),
    sort: str | None = Query(None, description="-prop,other"),
    limit: int = Query(500, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """List object instances from the ontology graph — one page of an object set.

    The graph *is* the object layer: dataset tables and ``object_instances`` are what gets
    indexed into it (a source and a write queue), never a second read path. A deployment
    without a Neo4j data source, or a type that was never indexed, therefore gets an explicit
    answer instead of a silently empty list.

    The set is `search` + `f` (typed conditions, optionally through one link), ordered by `sort`;
    the legacy `prop.<name>=value` spelling is accepted and means `eq`.
    """
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    await _require_object_type_read(request, db, object_type_id)

    legacy = parse_prop_filters(request)
    try:
        filters = parse_object_filters(f, legacy)
        order = parse_object_sort(sort)
    except ObjectQueryError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    _check_property_names(
        obj_type=obj_type,
        filters=filters,
        sort=order,
        link_targets=await _known_link_targets(db, obj_type),
    )
    filters = [*await object_scope_filters(db, request, obj_type), *filters]
    id_props = resolve_id_properties(obj_type)
    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(
            status_code=409,
            detail=(
                "Ontology objects are read from the graph. Add a Neo4j data source "
                "(Console → Data Sources), then index this object type."
            ),
        )

    label = object_label(obj_type)
    link_info = await _object_link_info(db, obj_type)
    search_subject = await search_fields(db, obj_type)

    def _query(driver):
        return query_object_set(
            driver,
            label,
            search=search,
            limit=limit,
            offset=offset,
            key_properties=id_props,
            filters=filters,
            sort=order,
            link_info=link_info,
            search_fields=search_subject,
        )

    try:
        rows, total = await run_with_neo4j_driver(neo4j_ds, _query)
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e

    # An empty, unfiltered page can mean "no objects" or "never indexed". Say which.
    indexed: bool | None = True
    if total == 0 and not search and not filters:
        indexed = not await _has_unindexed_source(db, obj_type)
    return _instances_from_graph(rows, object_type_id, total, indexed)


async def _has_unindexed_source(db: AsyncSession, obj_type: ObjectType) -> bool:
    """Whether this type has rows to index that the graph does not show."""
    if obj_type.dataset_id:
        return await get_dataset_row_count(db, obj_type.dataset_id) > 0
    return await _object_instance_count(db, obj_type.id) > 0


def _instances_from_graph(
    rows: list[dict], object_type_id: str, total: int, indexed: bool | None = None
) -> ObjectInstanceListResponse:
    return ObjectInstanceListResponse(
        items=[
            ObjectInstanceResponse(
                id=str(r["id"]),
                object_type_id=object_type_id,
                data=r["data"],
                created_at=None,
                updated_at=None,
            )
            for r in rows
        ],
        total=total,
        indexed=indexed,
    )


@router.post("/{object_type_id}/objects", response_model=ObjectInstanceResponse, status_code=201)
async def create_object_instance(
    object_type_id: str,
    request: Request,
    body: ObjectInstanceCreate,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    await _require_object_type_write(request, db, object_type_id)
    if obj_type.dataset_id:
        raise HTTPException(
            status_code=400,
            detail="Cannot create hand instances on a dataset-backed object type",
        )
    instance = ObjectInstance(
        id=str(uuid.uuid4()),
        object_type_id=object_type_id,
        data=body.data or {},
    )
    db.add(instance)
    await db.flush()
    await db.refresh(instance)
    try:
        await sync_queue_ids_to_neo4j(db, obj_type, upsert_ids=[instance.id], delete_ids=[])
    except Exception as e:
        await db.rollback()
        raise HTTPException(status_code=502, detail=f"Queued but Neo4j sync failed: {e}") from e
    return ObjectInstanceResponse(
        id=instance.id,
        object_type_id=instance.object_type_id,
        data=instance.data or {},
        created_at=instance.created_at,
        updated_at=instance.updated_at,
    )


@router.get("/{object_type_id}/objects/{object_id}", response_model=ObjectInstanceResponse)
async def get_object_instance(
    object_type_id: str,
    object_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Read one object from the ontology graph.

    The graph is the object layer; the queue row is a write buffer, not a read path. A type
    that was never indexed therefore answers 404 rather than handing back a queue row the
    rest of the ontology cannot see.
    """
    await _require_object_type_read(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")

    props = await fetch_object_from_neo4j(db, obj_type, object_id)
    if props:
        return ObjectInstanceResponse(
            id=object_id,
            object_type_id=object_type_id,
            data=props,
            created_at=None,
            updated_at=None,
        )

    instance = await db.get(ObjectInstance, object_id)
    if instance and instance.object_type_id == object_type_id:
        # The row exists in the write queue but not in the graph: it is not readable yet.
        raise HTTPException(
            status_code=404,
            detail="Object is not in the ontology graph yet. Index this object type and retry.",
        )
    raise HTTPException(status_code=404, detail="Object not found")


@router.get(
    "/{object_type_id}/objects/{object_id}/action-logs", response_model=ObjectActionLogResponse
)
async def get_object_action_logs(
    object_type_id: str,
    object_id: str,
    request: Request,
    limit: int = Query(10, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
):
    """What happened to this object: the Actions run against it, newest first.

    The action log already records every run against an object; without this, the only way to ask "who changed this, and
    when" was to open each Action type's own log. It is a record of **Actions**, not a full change history — a dataset
    re-index or a Function's own writes do not pass through here, and the panel says so.
    """
    await _require_object_type_read(request, db, object_type_id)
    rows = (
        await db.execute(
            select(OntologyActionLog, OntologyActionType)
            .join(OntologyActionType, OntologyActionType.id == OntologyActionLog.action_type_id)
            .where(OntologyActionLog.object_id == object_id)
            .order_by(OntologyActionLog.created_at.desc())
            .limit(limit)
        )
    ).all()
    return ObjectActionLogResponse(
        items=[
            ObjectActionLogEntry(
                id=log.id,
                action_type_id=log.action_type_id,
                action_name=action.display_name,
                status=log.status,
                caller_user_id=log.caller_user_id,
                error=log.error_message,
                created_at=log.created_at,
            )
            for log, action in rows
            if action.object_type_id == object_type_id
        ]
    )


@router.get("/{object_type_id}/objects/{object_id}/links", response_model=ObjectLinksResponse)
async def get_object_links(
    object_type_id: str,
    object_id: str,
    request: Request,
    per_link: int = Query(default=10, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    f: list[str] = Query(default=[]),
    db: AsyncSession = Depends(get_db),
):
    """One hop from one object: its neighbours, grouped by the link type that connects them.

    An object on its own is a row of properties. What makes it part of an ontology is what it is attached to, and this
    is the read an Object View needs — the same one-hop relation the chart filters use, asked in the other direction.
    Repeatable `f=<prop>:<op>:<value>` conditions narrow the neighbours themselves (the object type on the far side).
    """
    await _require_object_type_read(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    columns = resolve_write_id_columns(obj_type)
    try:
        values = decode_object_id(object_id, columns)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        neighbour_filters = parse_object_filters(f) if f else []
        where, where_params = object_where_clause(neighbour_filters, link_info={}, prefix="m")
    except ObjectQueryError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    links = (
        (
            await db.execute(
                select(LinkType).where(
                    or_(
                        LinkType.source_object_type_id == obj_type.id,
                        LinkType.target_object_type_id == obj_type.id,
                    )
                )
            )
        )
        .scalars()
        .all()
    )
    if not links:
        return ObjectLinksResponse(items=[])

    other_ids = {link.target_object_type_id for link in links} | {
        link.source_object_type_id for link in links
    }
    types = {
        row.id: row
        for row in (await db.execute(select(ObjectType).where(ObjectType.id.in_(other_ids))))
        .scalars()
        .all()
    }

    # One query per (relation, direction, target label) — links that share all three are one traversal.
    groups: dict[tuple[str, str, str], int] = {}
    for link in links:
        other_id = (
            link.target_object_type_id
            if link.source_object_type_id == obj_type.id
            else link.source_object_type_id
        )
        other = types.get(other_id)
        if other is None:
            continue
        direction = "out" if link.source_object_type_id == obj_type.id else "in"
        groups[(link_rel_type(link), direction, object_label(other))] = per_link

    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="No ontology graph is configured")
    try:
        found = await run_with_neo4j_driver(
            neo4j_ds,
            lambda driver: neighbours_of_object(
                driver, object_label(obj_type), columns, values, groups, offset, where, where_params
            ),
        )
    except SearchSyntaxError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e

    items: list[ObjectLinkGroupResponse] = []
    for link in links:
        other_id = (
            link.target_object_type_id
            if link.source_object_type_id == obj_type.id
            else link.source_object_type_id
        )
        other = types.get(other_id)
        if other is None:
            continue
        direction = "out" if link.source_object_type_id == obj_type.id else "in"
        rows, total = found.get((link_rel_type(link), direction, object_label(other)), ([], 0))
        key_props = resolve_write_id_columns(other)
        display = other.display_property or (key_props[0] if key_props else "id")
        objects = []
        for row in rows[:per_link]:
            key_values = [row.get(name) for name in key_props]
            label = row.get(display)
            objects.append(
                LinkedObjectResponse(
                    id=encode_object_id(key_values),
                    label=str(label) if label is not None else "",
                    data=row,
                )
            )
        items.append(
            ObjectLinkGroupResponse(
                link_type_id=link.id,
                api_name=link.api_name or link.name,
                name=link.name,
                direction=direction,
                target_type_id=other.id,
                target_type_name=other.name,
                objects=objects,
                count=total,
                has_more=total > offset + len(objects),
            )
        )
    return ObjectLinksResponse(items=items)


@router.get("/{object_type_id}/objects/{object_id}/path", response_model=ObjectPathResponse)
async def get_object_path(
    object_type_id: str,
    object_id: str,
    request: Request,
    to_type: str = Query(...),
    to_object: str = Query(...),
    max_hops: int = Query(default=4, ge=1, le=6),
    db: AsyncSession = Depends(get_db),
):
    """How two objects are connected: the shortest chain of links between them, within `max_hops` (at most 6).

    "Why is this one related to that one" is a walk, not a property — the same question a rule's `path` or
    `traverse` asks. Undirected on purpose: the reader wants the chain, not an orientation.
    """
    await _require_object_type_read(request, db, object_type_id)
    await _require_object_type_read(request, db, to_type)
    left = await db.get(ObjectType, object_type_id)
    right = await db.get(ObjectType, to_type)
    if not left or not right:
        raise HTTPException(status_code=404, detail="Object type not found")
    left_columns = resolve_write_id_columns(left)
    right_columns = resolve_write_id_columns(right)
    try:
        left_values = decode_object_id(object_id, left_columns)
        right_values = decode_object_id(to_object, right_columns)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="No ontology graph is configured")
    try:
        found = await run_with_neo4j_driver(
            neo4j_ds,
            lambda driver: shortest_path_between(
                driver,
                object_label(left),
                left_columns,
                left_values,
                object_label(right),
                right_columns,
                right_values,
                max_hops,
            ),
        )
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
    if not found:
        return ObjectPathResponse(found=False)

    raw_nodes, raw_rels = found
    all_types = (await db.execute(select(ObjectType))).scalars().all()
    type_by_label = {object_label(obj_type): obj_type for obj_type in all_types}
    all_links = (await db.execute(select(LinkType))).scalars().all()
    link_by_rel = {link_rel_type(link): link for link in all_links}

    nodes: list[ObjectPathNode] = []
    for raw in raw_nodes:
        props = raw["props"]
        first_label = (raw["labels"] or [""])[0]
        obj_type = type_by_label.get(first_label)
        if obj_type is None:
            nodes.append(
                ObjectPathNode(
                    id=str(props.get("id") or raw["element_id"]),
                    type_name=first_label or "?",
                    label=str(props.get("name") or ""),
                )
            )
            continue
        columns = resolve_write_id_columns(obj_type)
        values = [props.get(column) for column in columns]
        api_id = (
            encode_object_id(values)
            if values and all(value is not None for value in values)
            else str(props.get("id") or raw["element_id"])
        )
        display_key = obj_type.display_property or (columns[0] if columns else "id")
        display = props.get(display_key)
        nodes.append(
            ObjectPathNode(
                id=api_id,
                type_id=obj_type.id,
                type_name=obj_type.name,
                label=str(display) if display is not None else "",
            )
        )

    links: list[ObjectPathLink] = []
    for index, rel in enumerate(raw_rels):
        link = link_by_rel.get(rel["type"])
        links.append(
            ObjectPathLink(
                link_type_id=link.id if link is not None else None,
                name=link.name if link is not None else rel["type"],
                forward=rel["start"] == raw_nodes[index]["element_id"],
            )
        )

    return ObjectPathResponse(found=True, nodes=nodes, links=links)


@router.post("/links-between", response_model=ObjectLinksBetweenResponse)
async def links_between(
    body: ObjectLinksBetweenRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Links among a set of objects: which given objects are connected to each other, and by which link type.

    The graph browser has a canvas of objects and asks whether any edge exists between them that it has not drawn
    yet — an expansion only knows the links it walked out along, never the ones between two objects it already holds.
    """
    if len(body.objects) < 2:
        return ObjectLinksBetweenResponse(edges=[])
    by_type: dict[str, list[str]] = {}
    for obj in body.objects:
        by_type.setdefault(obj.type_id, []).append(obj.object_id)

    types: dict[str, ObjectType] = {}
    keys_by_type: dict[str, list[tuple[str, ...]]] = {}
    for type_id, ids in by_type.items():
        await _require_object_type_read(request, db, type_id)
        obj_type = await db.get(ObjectType, type_id)
        if obj_type is None:
            raise HTTPException(status_code=404, detail="Object type not found")
        columns = resolve_write_id_columns(obj_type)
        try:
            keys_by_type[type_id] = [tuple(decode_object_id(object_id, columns)) for object_id in ids]
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        types[type_id] = obj_type

    links = (
        (
            await db.execute(
                select(LinkType).where(
                    LinkType.source_object_type_id.in_(list(types)),
                    LinkType.target_object_type_id.in_(list(types)),
                )
            )
        )
        .scalars()
        .all()
    )
    if not links:
        return ObjectLinksBetweenResponse(edges=[])

    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="No ontology graph is configured")

    edges: list[ObjectLinkBetweenEdge] = []
    for link in links:
        source_type = types[link.source_object_type_id]
        target_type = types[link.target_object_type_id]
        source_columns = resolve_write_id_columns(source_type)
        target_columns = resolve_write_id_columns(target_type)
        rel_type = link_rel_type(link)
        source_label = object_label(source_type)
        target_label = object_label(target_type)
        source_keys = keys_by_type[source_type.id]
        target_keys = keys_by_type[target_type.id]

        def _query(
            driver,
            rel_type: str = rel_type,
            source_label: str = source_label,
            source_columns: list[str] = source_columns,
            source_keys: list[tuple[str, ...]] = source_keys,
            target_label: str = target_label,
            target_columns: list[str] = target_columns,
            target_keys: list[tuple[str, ...]] = target_keys,
        ):
            return links_between_objects(
                driver,
                rel_type,
                source_label,
                source_columns,
                source_keys,
                target_label,
                target_columns,
                target_keys,
            )

        try:
            pairs = await run_with_neo4j_driver(neo4j_ds, _query)
        except NEO4J_ERRORS as e:
            raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e
        for source_key, target_key in pairs:
            edges.append(
                ObjectLinkBetweenEdge(
                    link_type_id=link.id,
                    name=link.name,
                    source=ObjectRef(
                        type_id=source_type.id, object_id=encode_object_id(list(source_key))
                    ),
                    target=ObjectRef(
                        type_id=target_type.id, object_id=encode_object_id(list(target_key))
                    ),
                )
            )
    return ObjectLinksBetweenResponse(edges=edges)


def _object_id_clause(
    prefix: str, columns: list[str], object_ids: list[str], key: str
) -> tuple[str, dict]:
    """`(clause, params)` restricting a node variable to a set of object ids (their key values)."""
    values: list[list[str]] = []
    for object_id in object_ids:
        try:
            values.append(decode_object_id(object_id, columns))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if len(columns) == 1:
        return f"{prefix}.`{columns[0]}` IN ${key}", {key: [value[0] for value in values]}
    parts: list[str] = []
    params: dict = {}
    for i, value in enumerate(values):
        conds: list[str] = []
        for j, column in enumerate(columns):
            name = f"{key}_{i}_{j}"
            conds.append(f"{prefix}.`{column}` = ${name}")
            params[name] = value[j]
        parts.append("(" + " AND ".join(conds) + ")")
    return " OR ".join(parts), params


MAX_WALK_STEPS = 4


@router.post("/{object_type_id}/objects/{object_id}/walk", response_model=ObjectWalkResponse)
async def walk_from_object(
    object_type_id: str,
    object_id: str,
    body: ObjectWalkRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Follow a chain of link types from one object — the Search Around panel's multi-step walk.

    Each step names a link type and a direction relative to the node it starts from, with optional `f=` filters on
    the node it reaches. One Cypher pattern walks the whole chain, so a filter on a later step narrows the count of
    every earlier step (as Vertex's panel does). Returns the per-step distinct counts plus the nodes and links of up
    to 25 complete chains, ready to be added to the canvas.
    """
    if not body.steps:
        raise HTTPException(status_code=400, detail="A walk needs at least one step")
    if len(body.steps) > MAX_WALK_STEPS:
        raise HTTPException(status_code=400, detail=f"A walk takes at most {MAX_WALK_STEPS} steps")

    await _require_object_type_read(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if obj_type is None:
        raise HTTPException(status_code=404, detail="Object type not found")
    columns = resolve_write_id_columns(obj_type)
    try:
        values = decode_object_id(object_id, columns)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    current_type = obj_type
    step_payload: list[dict] = []
    step_links: list[tuple[LinkType, str, ObjectType]] = []
    for index, step in enumerate(body.steps, start=1):
        direction = step.direction if step.direction in ("out", "in") else None
        if direction is None:
            raise HTTPException(status_code=400, detail="direction must be 'out' or 'in'")
        link = await db.get(LinkType, step.link_type_id)
        if link is None:
            raise HTTPException(status_code=404, detail="Link type not found")
        if direction == "out":
            if link.source_object_type_id != current_type.id:
                raise HTTPException(status_code=400, detail="This relation does not start from the current type")
            next_type_id = link.target_object_type_id
        else:
            if link.target_object_type_id != current_type.id:
                raise HTTPException(status_code=400, detail="This relation does not end at the current type")
            next_type_id = link.source_object_type_id
        next_type = await db.get(ObjectType, next_type_id)
        if next_type is None:
            raise HTTPException(status_code=400, detail="The relation points at an unknown object type")
        await _require_object_type_read(request, db, next_type.id)
        try:
            neighbour_filters = parse_object_filters(step.filters) if step.filters else []
            clause, params = object_where_clause(
                neighbour_filters,
                link_info={},
                prefix=f"n{index}",
                param_prefix=f"f{index}",
            )
        except ObjectQueryError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        where = clause[len("WHERE ") :] if clause.startswith("WHERE ") else clause
        if step.object_ids:
            try:
                id_clause, id_params = _object_id_clause(
                    f"n{index}",
                    resolve_write_id_columns(next_type),
                    step.object_ids,
                    f"ids{index}",
                )
            except HTTPException:
                raise
            where = f"({where}) AND ({id_clause})" if where else id_clause
            params.update(id_params)
        step_payload.append(
            {
                "rel_type": link_rel_type(link),
                "direction": direction,
                "label": object_label(next_type),
                "where": where,
                "params": params,
            }
        )
        step_links.append((link, direction, next_type))
        current_type = next_type

    neo4j_ds = await get_first_neo4j_datasource(db)
    if not neo4j_ds:
        raise HTTPException(status_code=409, detail="No ontology graph is configured")
    try:
        counts, rows = await run_with_neo4j_driver(
            neo4j_ds,
            lambda driver: walk_objects(driver, object_label(obj_type), columns, values, step_payload),
        )
    except NEO4J_ERRORS as e:
        raise HTTPException(status_code=503, detail=f"Ontology graph unavailable: {e}") from e

    key_columns = [resolve_write_id_columns(t) for _, _, t in step_links]
    nodes_by_key: dict[tuple[str, str], ObjectWalkNode] = {}
    edges_by_key: dict[tuple[str, str, str], ObjectWalkEdge] = {}

    def node_of(type_row: ObjectType, props: dict, kcols: list[str]) -> tuple[str, str]:
        key_values = [props.get(name) for name in kcols]
        api_id = encode_object_id(["" if value is None else str(value) for value in key_values])
        display = type_row.display_property or (kcols[0] if kcols else "id")
        raw_label = props.get(display)
        return api_id, "" if raw_label is None else str(raw_label)

    finals: list[str] = []
    for row in rows:
        if len(finals) >= 25:
            break
        previous = (obj_type.id, object_id)
        for i, props in enumerate(row):
            link, direction, target_type = step_links[i]
            api_id, label = node_of(target_type, props, key_columns[i])
            node_key = (target_type.id, api_id)
            if node_key not in nodes_by_key:
                nodes_by_key[node_key] = ObjectWalkNode(
                    type_id=target_type.id, object_id=api_id, label=label, data=props
                )
            source_ref = ObjectRef(type_id=previous[0], object_id=previous[1])
            target_ref = ObjectRef(type_id=target_type.id, object_id=api_id)
            edge_source, edge_target = (
                (source_ref, target_ref) if direction == "out" else (target_ref, source_ref)
            )
            edge_key = (link.id, edge_source.object_id + edge_source.type_id, edge_target.object_id + edge_target.type_id)
            if edge_key not in edges_by_key:
                edges_by_key[edge_key] = ObjectWalkEdge(
                    link_type_id=link.id, name=link.name, source=edge_source, target=edge_target
                )
            previous = node_key
        if previous[1] not in finals:
            finals.append(previous[1])

    return ObjectWalkResponse(
        counts=counts,
        nodes=list(nodes_by_key.values()),
        edges=list(edges_by_key.values()),
    )


@router.put("/{object_type_id}/objects/{object_id}", response_model=ObjectInstanceResponse)
async def update_object_instance(
    object_type_id: str,
    object_id: str,
    request: Request,
    body: ObjectInstanceUpdate,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    await _require_object_type_write(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    if obj_type.dataset_id:
        raise HTTPException(
            status_code=400,
            detail="Cannot update hand instances on a dataset-backed object type",
        )

    instance = await db.get(ObjectInstance, object_id)
    if not instance or instance.object_type_id != object_type_id:
        # Seed queue from Neo4j when the node exists but the queue row does not.
        props = await fetch_object_from_neo4j(db, obj_type, object_id)
        if not props:
            raise HTTPException(status_code=404, detail="Object not found")
        instance = ObjectInstance(
            id=object_id,
            object_type_id=object_type_id,
            data={k: v for k, v in props.items() if k not in ("id", "__rid")},
        )
        db.add(instance)
        await db.flush()

    if body.data is not None:
        instance.data = body.data
    await db.flush()
    await db.refresh(instance)
    try:
        await sync_queue_ids_to_neo4j(db, obj_type, upsert_ids=[instance.id], delete_ids=[])
    except Exception as e:
        await db.rollback()
        raise HTTPException(status_code=502, detail=f"Queued but Neo4j sync failed: {e}") from e
    return ObjectInstanceResponse(
        id=instance.id,
        object_type_id=instance.object_type_id,
        data=instance.data or {},
        created_at=instance.created_at,
        updated_at=instance.updated_at,
    )


@router.delete("/{object_type_id}/objects/{object_id}", status_code=204)
async def delete_object_instance(
    object_type_id: str,
    object_id: str,
    request: Request,
    _: str = Depends(require_any_permission(PERM_CONSOLE_OBJECT_TYPES, PERM_ONTOLOGY_WRITE)),
    db: AsyncSession = Depends(get_db),
):
    await _require_object_type_write(request, db, object_type_id)
    obj_type = await db.get(ObjectType, object_type_id)
    if not obj_type:
        raise HTTPException(status_code=404, detail="Object type not found")
    if obj_type.dataset_id:
        raise HTTPException(
            status_code=400,
            detail="Cannot delete hand instances on a dataset-backed object type",
        )

    instance = await db.get(ObjectInstance, object_id)
    if instance and instance.object_type_id == object_type_id:
        await db.execute(
            LinkInstance.__table__.delete().where(
                or_(
                    LinkInstance.source_object_id == object_id,
                    LinkInstance.target_object_id == object_id,
                )
            )
        )
        await db.delete(instance)
        await db.flush()
    else:
        props = await fetch_object_from_neo4j(db, obj_type, object_id)
        if not props:
            raise HTTPException(status_code=404, detail="Object not found")

    try:
        await sync_queue_ids_to_neo4j(db, obj_type, upsert_ids=[], delete_ids=[object_id])
    except Exception as e:
        await db.rollback()
        raise HTTPException(status_code=502, detail=f"Queued but Neo4j sync failed: {e}") from e
