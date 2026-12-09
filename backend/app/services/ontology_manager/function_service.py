"""Ontology function registry — CRUD, versions, publish, resolve."""

from __future__ import annotations

import copy
import uuid

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.ontology_function import (
    OntologyActionType,
    OntologyFunction,
    OntologyFunctionVersion,
)
from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.services.ontology_manager.function_external_usage import function_external_service_status
from app.schemas.ontology_functions import (
    OntologyFunctionExternalService,
    OntologyFunctionCreate,
    OntologyFunctionResponse,
    OntologyFunctionSchemaRelations,
    OntologyFunctionUpdate,
    OntologyFunctionValidateResponse,
    OntologyFunctionVersionCreate,
    OntologyFunctionVersionResponse,
    OntologySchemaFieldRef,
)
from app.services.ontology_manager.constants import FUNCTION_ID_PREFIX, ID_HEX_LENGTH, VERSION_ID_PREFIX
from app.services.ontology_manager.logic_validate import validate_flow_spec
from app.services.ontology_manager.function_templates import (
    DEFAULT_FUNCTION_SOURCE,
    extract_function_uses,
    validate_function_source,
)
from app.services.ontology_manager.ontology_io_schema import (
    collect_schema_relations,
    validate_schema_structure,
)


def new_function_id() -> str:
    return f"{FUNCTION_ID_PREFIX}{uuid.uuid4().hex[:ID_HEX_LENGTH]}"


def new_version_id() -> str:
    return f"{VERSION_ID_PREFIX}{uuid.uuid4().hex[:ID_HEX_LENGTH]}"


def version_to_response(ver: OntologyFunctionVersion) -> OntologyFunctionVersionResponse:
    return OntologyFunctionVersionResponse(
        id=ver.id,
        function_id=ver.function_id,
        version=ver.version,
        source_code=ver.source_code,
        input_schema=ver.input_schema,
        output_schema=ver.output_schema,
        flow_spec=ver.flow_spec,
        entrypoint=ver.entrypoint,
        runtime=ver.runtime,
        validation_result=ver.validation_result,
        created_by=ver.created_by,
        created_by_name=ver.created_by_name,
        created_at=ver.created_at,
    )


async def get_function(db: AsyncSession, function_id: str) -> OntologyFunction:
    fn = (
        await db.execute(select(OntologyFunction).where(OntologyFunction.id == function_id))
    ).scalar_one_or_none()
    if not fn:
        raise HTTPException(status_code=404, detail="Function not found")
    return fn


async def get_function_by_api_name(db: AsyncSession, api_name: str) -> OntologyFunction:
    fn = (
        await db.execute(select(OntologyFunction).where(OntologyFunction.api_name == api_name))
    ).scalar_one_or_none()
    if not fn:
        raise HTTPException(status_code=404, detail="Function not found")
    return fn


async def latest_version(db: AsyncSession, function_id: str) -> OntologyFunctionVersion | None:
    return (
        await db.execute(
            select(OntologyFunctionVersion)
            .where(OntologyFunctionVersion.function_id == function_id)
            .order_by(OntologyFunctionVersion.version.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def _version_summaries(
    db: AsyncSession, function_ids: list[str]
) -> tuple[dict[str, int], dict[str, int]]:
    """Return (latest_version_by_fn_id, published_version_num_by_fn_id)."""
    if not function_ids:
        return {}, {}

    rows = (
        await db.execute(
            select(OntologyFunctionVersion).where(OntologyFunctionVersion.function_id.in_(function_ids))
        )
    ).scalars().all()

    latest: dict[str, int] = {}
    for ver in rows:
        cur = latest.get(ver.function_id)
        if cur is None or ver.version > cur:
            latest[ver.function_id] = ver.version

    fns = (
        await db.execute(select(OntologyFunction).where(OntologyFunction.id.in_(function_ids)))
    ).scalars().all()
    pub_version_ids = [fn.published_version_id for fn in fns if fn.published_version_id]
    pub_by_fn: dict[str, int] = {}
    if pub_version_ids:
        pub_rows = (
            await db.execute(select(OntologyFunctionVersion).where(OntologyFunctionVersion.id.in_(pub_version_ids)))
        ).scalars().all()
        pub_id_to_num = {v.id: v.version for v in pub_rows}
        for fn in fns:
            if fn.published_version_id and fn.published_version_id in pub_id_to_num:
                pub_by_fn[fn.id] = pub_id_to_num[fn.published_version_id]

    return latest, pub_by_fn


def _relations_from_version(ver: OntologyFunctionVersion | None) -> OntologyFunctionSchemaRelations | None:
    if ver is None:
        return None
    raw = collect_schema_relations(ver.input_schema, ver.output_schema)
    return OntologyFunctionSchemaRelations(
        object_type_names=raw["object_type_names"],
        link_type_names=raw["link_type_names"],
        fields=[OntologySchemaFieldRef(**f) for f in raw["fields"]],
        input_schema=ver.input_schema,
        output_schema=ver.output_schema,
        version=ver.version,
    )


async def latest_versions_by_fn(
    db: AsyncSession, function_ids: list[str]
) -> dict[str, OntologyFunctionVersion]:
    if not function_ids:
        return {}
    rows = (
        await db.execute(
            select(OntologyFunctionVersion).where(OntologyFunctionVersion.function_id.in_(function_ids))
        )
    ).scalars().all()
    best: dict[str, OntologyFunctionVersion] = {}
    for ver in rows:
        cur = best.get(ver.function_id)
        if cur is None or ver.version > cur.version:
            best[ver.function_id] = ver
    return best


def schema_relations_from_version(ver: OntologyFunctionVersion | None) -> OntologyFunctionSchemaRelations | None:
    return _relations_from_version(ver)


async def assert_io_schemas_ok(
    db: AsyncSession,
    *,
    input_schema: dict | None,
    output_schema: dict | None,
) -> None:
    """Reject malformed x-ontology and unknown OT/LT type_name references."""
    errors = [
        *validate_schema_structure(input_schema, label="input_schema"),
        *validate_schema_structure(output_schema, label="output_schema"),
    ]
    rel = collect_schema_relations(input_schema, output_schema)
    if rel["object_type_names"]:
        found = {
            row
            for row in (
                await db.execute(
                    select(ObjectType.name).where(ObjectType.name.in_(rel["object_type_names"]))
                )
            ).scalars().all()
        }
        for name in rel["object_type_names"]:
            if name not in found:
                errors.append(f"Unknown object type in schema: {name}")
    if rel["link_type_names"]:
        found = {
            row
            for row in (
                await db.execute(select(LinkType.name).where(LinkType.name.in_(rel["link_type_names"])))
            ).scalars().all()
        }
        for name in rel["link_type_names"]:
            if name not in found:
                errors.append(f"Unknown link type in schema: {name}")
    if errors:
        raise HTTPException(status_code=400, detail={"message": "Invalid I/O schema", "errors": errors})


def function_to_response(
    fn: OntologyFunction,
    *,
    latest_version_num: int | None,
    published_version_num: int | None,
    schema_relations: OntologyFunctionSchemaRelations | None = None,
    external_services: list[OntologyFunctionExternalService] | None = None,
) -> OntologyFunctionResponse:
    return OntologyFunctionResponse(
        id=fn.id,
        api_name=fn.api_name,
        display_name=fn.display_name,
        description=fn.description,
        source=fn.source,
        object_type_id=fn.object_type_id,
        development_status=fn.development_status,
        status=fn.status,
        published_version_id=fn.published_version_id,
        published_version=published_version_num,
        latest_version=latest_version_num,
        schema_relations=schema_relations,
        external_services=external_services or [],
        created_by=fn.created_by,
        created_by_name=fn.created_by_name,
        created_at=fn.created_at,
        updated_at=fn.updated_at,
    )


async def function_to_response_for_one(db: AsyncSession, fn: OntologyFunction) -> OntologyFunctionResponse:
    latest, pub = await _version_summaries(db, [fn.id])
    ver_map = await latest_versions_by_fn(db, [fn.id])
    return function_to_response(
        fn,
        latest_version_num=latest.get(fn.id),
        published_version_num=pub.get(fn.id),
        schema_relations=_relations_from_version(ver_map.get(fn.id)),
        external_services=[
            OntologyFunctionExternalService(api_name=name, registered=registered)
            for name, registered in await function_external_service_status(db, fn.id)
        ],
    )


async def list_functions(
    db: AsyncSession,
    *,
    limit: int,
    offset: int,
    source: str | None = None,
) -> tuple[list[OntologyFunctionResponse], int]:
    """`source` splits the two authoring modes over one registry: `code` (source files) and `logic` (Logic functions)."""
    count_q = select(func.count()).select_from(OntologyFunction)
    rows_q = select(OntologyFunction)
    if source:
        count_q = count_q.where(OntologyFunction.source == source)
        rows_q = rows_q.where(OntologyFunction.source == source)
    total = (await db.execute(count_q)).scalar_one()
    rows = (
        await db.execute(rows_q.order_by(OntologyFunction.api_name).offset(offset).limit(limit))
    ).scalars().all()
    ids = [fn.id for fn in rows]
    latest, pub = await _version_summaries(db, ids)
    ver_map = await latest_versions_by_fn(db, ids)
    items = [
        function_to_response(
            fn,
            latest_version_num=latest.get(fn.id),
            published_version_num=pub.get(fn.id),
            schema_relations=_relations_from_version(ver_map.get(fn.id)),
        )
        for fn in rows
    ]
    return items, total


async def create_function(
    db: AsyncSession,
    body: OntologyFunctionCreate,
    *,
    created_by: str | None,
    created_by_name: str | None,
) -> OntologyFunction:
    exists = (
        await db.execute(select(OntologyFunction.id).where(OntologyFunction.api_name == body.api_name))
    ).scalar_one_or_none()
    if exists:
        raise HTTPException(status_code=409, detail="api_name already exists")

    await assert_io_schemas_ok(db, input_schema=body.input_schema, output_schema=body.output_schema)

    is_logic = body.source == "logic"
    source = body.source_code or ("" if is_logic else DEFAULT_FUNCTION_SOURCE)
    if is_logic:
        flow_errors = validate_flow_spec(body.flow_spec)
        valid, errors, warnings = (not flow_errors), flow_errors, []
    else:
        valid, errors, warnings = validate_function_source(source)
    fn_id = new_function_id()
    fn = OntologyFunction(
        id=fn_id,
        api_name=body.api_name,
        display_name=body.display_name,
        description=body.description,
        object_type_id=body.object_type_id,
        source=body.source,
        created_by=created_by,
        created_by_name=created_by_name,
    )
    db.add(fn)
    ver = OntologyFunctionVersion(
        id=new_version_id(),
        function_id=fn_id,
        version=1,
        source_code=source,
        input_schema=body.input_schema,
        output_schema=body.output_schema,
        flow_spec=body.flow_spec,
        validation_result={"valid": valid, "errors": errors, "warnings": warnings},
        created_by=created_by,
        created_by_name=created_by_name,
    )
    db.add(ver)
    await db.commit()
    await db.refresh(fn)
    return fn


async def update_function(db: AsyncSession, function_id: str, body: OntologyFunctionUpdate) -> OntologyFunction:
    fn = await get_function(db, function_id)
    if body.display_name is not None:
        fn.display_name = body.display_name
    if body.description is not None:
        fn.description = body.description
    if body.object_type_id is not None:
        fn.object_type_id = body.object_type_id or None
    if body.development_status is not None:
        fn.development_status = body.development_status
    if body.status is not None:
        fn.status = body.status
    await db.commit()
    await db.refresh(fn)
    return fn


async def delete_function(db: AsyncSession, function_id: str) -> str:
    """Delete a function and return its name — the audit log cannot learn it after the row is gone."""
    fn = await get_function(db, function_id)
    if fn.published_version_id and fn.status != "archived":
        raise HTTPException(status_code=400, detail="Archive or unpublish before delete")
    bound = (
        await db.execute(
            select(func.count()).select_from(OntologyActionType).where(OntologyActionType.function_id == function_id)
        )
    ).scalar_one()
    if bound:
        raise HTTPException(status_code=400, detail="Function is referenced by actions")
    # The label the audit log keeps; the row is about to disappear.
    name = fn.display_name or fn.api_name
    await db.delete(fn)
    await db.commit()
    return name


async def list_versions(db: AsyncSession, function_id: str) -> list[OntologyFunctionVersionResponse]:
    await get_function(db, function_id)
    rows = (
        await db.execute(
            select(OntologyFunctionVersion)
            .where(OntologyFunctionVersion.function_id == function_id)
            .order_by(OntologyFunctionVersion.version.desc())
        )
    ).scalars().all()
    return [version_to_response(v) for v in rows]


async def get_version(db: AsyncSession, function_id: str, version_id: str) -> OntologyFunctionVersionResponse:
    await get_function(db, function_id)
    ver = (
        await db.execute(
            select(OntologyFunctionVersion).where(
                OntologyFunctionVersion.id == version_id,
                OntologyFunctionVersion.function_id == function_id,
            )
        )
    ).scalar_one_or_none()
    if not ver:
        raise HTTPException(status_code=404, detail="Version not found")
    return version_to_response(ver)


async def create_version(
    db: AsyncSession,
    function_id: str,
    body: OntologyFunctionVersionCreate,
    *,
    created_by: str | None,
    created_by_name: str | None,
) -> OntologyFunctionVersionResponse:
    fn = await get_function(db, function_id)
    latest = await latest_version(db, function_id)
    # Preserve prior schemas when the client omits the fields (Editor often saves code only).
    # Explicit null clears; explicit {} / object replaces.
    fields_set = body.model_fields_set
    if "input_schema" in fields_set:
        input_schema = body.input_schema
    else:
        input_schema = latest.input_schema if latest else None
    if "output_schema" in fields_set:
        output_schema = body.output_schema
    else:
        output_schema = latest.output_schema if latest else None
    await assert_io_schemas_ok(db, input_schema=input_schema, output_schema=output_schema)
    next_ver = (latest.version + 1) if latest else 1
    # A Logic function's body is its flow; validating it as Python would only report "no entrypoint".
    if getattr(fn, "source", "code") == "logic":
        flow_errors = validate_flow_spec(body.flow_spec)
        valid, errors, warnings = (not flow_errors), flow_errors, []
    else:
        valid, errors, warnings = validate_function_source(body.source_code)
    ver = OntologyFunctionVersion(
        id=new_version_id(),
        function_id=function_id,
        version=next_ver,
        source_code=body.source_code,
        input_schema=input_schema,
        output_schema=output_schema,
        flow_spec=body.flow_spec,
        validation_result={"valid": valid, "errors": errors, "warnings": warnings},
        created_by=created_by,
        created_by_name=created_by_name,
    )
    db.add(ver)
    await db.commit()
    await db.refresh(ver)
    return version_to_response(ver)


def validate_source(body: OntologyFunctionVersionCreate) -> OntologyFunctionValidateResponse:
    valid, errors, warnings = validate_function_source(body.source_code)
    return OntologyFunctionValidateResponse(valid=valid, errors=errors, warnings=warnings)


async def validate_uses_dependencies(
    db: AsyncSession,
    source_code: str,
    *,
    entrypoint: str = "execute",
    self_api_name: str | None = None,
) -> list[str]:
    """Ensure every declared uses= dependency is a published function (not self)."""
    errors: list[str] = []
    for dep in extract_function_uses(source_code, entrypoint=entrypoint):
        if self_api_name and dep == self_api_name:
            errors.append(f"uses cannot reference self: {dep}")
            continue
        other = (
            await db.execute(select(OntologyFunction).where(OntologyFunction.api_name == dep))
        ).scalar_one_or_none()
        if not other:
            errors.append(f"uses dependency not found: {dep}")
        elif not other.published_version_id:
            errors.append(f"uses dependency is not published: {dep}")
    return errors


async def publish_function(
    db: AsyncSession,
    function_id: str,
    *,
    version_id: str | None,
) -> OntologyFunction:
    fn = await get_function(db, function_id)
    if version_id:
        ver = (
            await db.execute(
                select(OntologyFunctionVersion).where(
                    OntologyFunctionVersion.id == version_id,
                    OntologyFunctionVersion.function_id == function_id,
                )
            )
        ).scalar_one_or_none()
    else:
        ver = await latest_version(db, function_id)
    if not ver:
        raise HTTPException(status_code=404, detail="Version not found")
    if getattr(fn, "source", "code") == "logic":
        # A Logic function has no Python body and no `uses=` decorator; its flow is validated when it is saved.
        flow_errors = validate_flow_spec(ver.flow_spec)
        if flow_errors:
            raise HTTPException(
                status_code=400, detail={"message": "Validation failed", "errors": flow_errors}
            )
    else:
        valid, errors, _ = validate_function_source(ver.source_code, entrypoint=ver.entrypoint)
        if not valid:
            raise HTTPException(status_code=400, detail={"message": "Validation failed", "errors": errors})
        uses_errors = await validate_uses_dependencies(
            db,
            ver.source_code,
            entrypoint=ver.entrypoint,
            self_api_name=fn.api_name,
        )
        if uses_errors:
            raise HTTPException(status_code=400, detail={"message": "Validation failed", "errors": uses_errors})
    fn.published_version_id = ver.id
    fn.development_status = "active"
    await db.commit()
    await db.refresh(fn)
    return fn


async def resolve_version_for_execute(
    db: AsyncSession,
    fn: OntologyFunction,
    *,
    version_id: str | None,
    use_published: bool,
) -> OntologyFunctionVersion:
    if use_published:
        if not fn.published_version_id:
            raise HTTPException(status_code=400, detail="No published version")
        ver = (
            await db.execute(
                select(OntologyFunctionVersion).where(OntologyFunctionVersion.id == fn.published_version_id)
            )
        ).scalar_one_or_none()
    elif version_id:
        ver = (
            await db.execute(
                select(OntologyFunctionVersion).where(
                    OntologyFunctionVersion.id == version_id,
                    OntologyFunctionVersion.function_id == fn.id,
                )
            )
        ).scalar_one_or_none()
    else:
        ver = await latest_version(db, fn.id)
    if not ver:
        raise HTTPException(status_code=404, detail="Version not found")
    return ver

def replace_model_in_flow(
    flow_spec: dict | None, *, from_model_id: str | None, to_model_id: str | None
) -> tuple[dict | None, int]:
    """Point a flow's model nodes at another model. Returns (new spec, how many nodes changed).

    `from_model_id=None` means "every model node", `to_model_id=None` means "the default model". Nested bodies (a
    branch, a loop) are walked too — a model buried in a branch is exactly the one people forget to change.
    """
    if not isinstance(flow_spec, dict):
        return flow_spec, 0
    changed = 0

    def patch(node: dict) -> None:
        nonlocal changed
        if node.get("kind") == "model":
            current = node.get("model_id")
            if from_model_id is None or current == from_model_id:
                if to_model_id:
                    node["model_id"] = to_model_id
                else:
                    node.pop("model_id", None)
                changed += 1
        for nested_key in ("nodes",):
            for child in node.get(nested_key) or []:
                if isinstance(child, dict):
                    patch(child)
        for branch in node.get("branches") or []:
            if isinstance(branch, dict):
                for child in branch.get("nodes") or []:
                    if isinstance(child, dict):
                        patch(child)

    spec = copy.deepcopy(flow_spec)
    for node in spec.get("nodes") or []:
        if isinstance(node, dict):
            patch(node)
    return spec, changed


async def bulk_replace_model(
    db: AsyncSession,
    function_ids: list[str],
    *,
    from_model_id: str | None,
    to_model_id: str | None,
    created_by: str | None,
    created_by_name: str | None,
) -> list[dict]:
    """Save a new draft version of each Logic function with its model nodes repointed.

    A new version, not an edit: the old one stays published, so "which version ran with which model" is still
    answerable — and an Action pinned to a version keeps working.
    """
    results: list[dict] = []
    for function_id in function_ids:
        fn = (
            await db.execute(select(OntologyFunction).where(OntologyFunction.id == function_id))
        ).scalar_one_or_none()
        if fn is None:
            results.append({"function_id": function_id, "status": "missing", "changed": 0})
            continue
        if getattr(fn, "source", "code") != "logic":
            results.append(
                {"function_id": function_id, "api_name": fn.api_name, "status": "not_logic", "changed": 0}
            )
            continue
        latest = await latest_version(db, function_id)
        spec, changed = replace_model_in_flow(
            latest.flow_spec if latest else None,
            from_model_id=from_model_id,
            to_model_id=to_model_id,
        )
        if not latest or changed == 0:
            results.append(
                {
                    "function_id": function_id,
                    "api_name": fn.api_name,
                    "status": "unchanged",
                    "changed": 0,
                    "version": latest.version if latest else None,
                }
            )
            continue
        try:
            version = await create_version(
                db,
                function_id,
                OntologyFunctionVersionCreate(
                    source_code=latest.source_code or "",
                    input_schema=latest.input_schema,
                    output_schema=latest.output_schema,
                    flow_spec=spec,
                ),
                created_by=created_by,
                created_by_name=created_by_name,
            )
        except HTTPException as e:
            results.append(
                {
                    "function_id": function_id,
                    "api_name": fn.api_name,
                    "status": "failed",
                    "changed": 0,
                    "detail": str(e.detail),
                }
            )
            continue
        results.append(
            {
                "function_id": function_id,
                "api_name": fn.api_name,
                "status": "updated",
                "changed": changed,
                "version": version.version,
            }
        )
    return results
