"""Domain Services an Ontology Function may call (`client.external("turtle")`).

Two kinds, because two things can be true about where the service lives:

* ``http`` — a URL the function sandbox can reach itself. The registry holds the origin, the
  credential and the path prefixes; the request leaves from the sandbox.
* ``k8s_service`` — a Service inside a registered cluster. Its DNS only resolves inside the cluster,
  so the **backend** makes that call with the cluster's kubeconfig (the same tunnel the hosted-App
  proxy uses), after checking the same allowlist.

The Function source names the service either way; changing the transport is a registry edit, not a
code change. Secrets are stored encrypted, never listed, and resolved only at call time.
"""

from __future__ import annotations

import json
import uuid
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.api.auth import require_any_permission, require_auth
from app.api.ontology.deps import validate_api_name
from app.database import get_db
from app.models.domain_context import (
    RELATION_KINDS,
    SYMMETRIC_RELATION_KINDS,
    DomainContext,
    DomainContextObject,
    DomainContextObjectAssociation,
    DomainContextRelation,
)
from app.models.external_service import AUTH_KINDS, SERVICE_KINDS, DomainService
from app.models.kubernetes_cluster import KubernetesCluster
from app.models.ontology_function import OntologyActionType, OntologyFunction
from app.services.platform.credentials.credential_encryption import decrypt, encrypt
from app.services.ontology_manager.function_external_usage import external_service_names, function_sources
from app.services.runtime.kubernetes.cluster_service_proxy import (
    identity_headers,
    join_proxy_path,
    proxy_service_async,
)
from app.services.runtime.kubernetes.cluster_config import validate_resource_name
from app.services.identity.permissions.permission_catalog import PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE

router = APIRouter(
    prefix="/ontology/domain-services",
    tags=["ontology-domain-services"],
    dependencies=[Depends(require_auth)],
)

MAX_TIMEOUT_SECONDS = 60
CALL_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")


class DomainServiceCreate(BaseModel):
    api_name: str = Field(min_length=1, max_length=128)
    display_name: str = Field(min_length=1, max_length=256)
    description: str | None = None
    context_id: str | None = None
    kind: str = "http"
    #: `http` only.
    base_url: str | None = None
    #: `k8s_service` only.
    cluster_id: str | None = None
    namespace: str | None = None
    service: str | None = None
    port: int | None = None
    base_path: str = ""
    auth_kind: str = "none"
    auth_header_name: str | None = None
    secret: str | None = None
    allowed_paths: list[str] = []
    timeout_seconds: int = 10


class DomainServiceUpdate(BaseModel):
    display_name: str | None = None
    description: str | None = None
    context_id: str | None = None
    kind: str | None = None
    base_url: str | None = None
    cluster_id: str | None = None
    namespace: str | None = None
    service: str | None = None
    port: int | None = None
    base_path: str | None = None
    auth_kind: str | None = None
    auth_header_name: str | None = None
    #: Omit to keep the stored secret; send an empty string to clear it.
    secret: str | None = None
    allowed_paths: list[str] | None = None
    timeout_seconds: int | None = None


class DomainServiceConsumerRef(BaseModel):
    id: str
    api_name: str
    display_name: str
    kind: str


class DomainServiceResponse(BaseModel):
    id: str
    api_name: str
    display_name: str
    description: str | None = None
    context_id: str
    context_name: str
    kind: str
    base_url: str | None = None
    cluster_id: str | None = None
    namespace: str | None = None
    service: str | None = None
    port: int | None = None
    base_path: str = ""
    auth_kind: str
    auth_header_name: str | None = None
    has_secret: bool
    allowed_paths: list[str]
    timeout_seconds: int
    #: Functions whose (published or latest) source mentions `client.external("<api_name>")` —
    #: a source scan, so it answers "is it safe to rotate/delete this?" rather than being a graph.
    used_by: list[DomainServiceConsumerRef] = []
    created_at: object
    updated_at: object


class DomainServiceResolveResponse(BaseModel):
    """What the function runtime needs. `transport` says who sends the request."""

    api_name: str
    kind: str
    transport: str  # direct | backend
    base_url: str | None = None
    base_path: str = ""
    auth_kind: str
    auth_header_name: str | None = None
    secret: str | None = None
    allowed_paths: list[str]
    timeout_seconds: int


class DomainServiceCallRequest(BaseModel):
    method: str
    path: str
    query: dict | None = None
    #: JSON body; the backend serializes it once and signs those exact bytes.
    body: object | None = None


class DomainServiceCallResponse(BaseModel):
    status: int
    body: object | None = None


class K8sClusterOption(BaseModel):
    id: str
    name: str
    default_namespace: str


class DomainContextCreate(BaseModel):
    api_name: str = Field(min_length=1, max_length=128)
    display_name: str = Field(min_length=1, max_length=256)
    description: str | None = None


class DomainContextUpdate(BaseModel):
    display_name: str | None = None
    description: str | None = None


class DomainContextObjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=256)
    description: str | None = None
    is_root: bool = False


class DomainContextObjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=256)
    description: str | None = None
    is_root: bool | None = None


class DomainContextObjectRef(BaseModel):
    id: str
    name: str
    description: str | None = None
    is_root: bool = False


class DomainContextObjectAssociationCreate(BaseModel):
    from_object_id: str
    to_object_id: str
    name: str = Field(min_length=1, max_length=256)
    description: str | None = None


class DomainContextObjectAssociationResponse(BaseModel):
    id: str
    context_id: str
    from_object_id: str
    from_object_name: str
    to_object_id: str
    to_object_name: str
    name: str
    description: str | None = None


class DomainContextResponse(BaseModel):
    id: str
    api_name: str
    display_name: str
    description: str | None = None
    service_count: int
    domain_object_count: int = 0
    domain_objects: list[DomainContextObjectRef] = Field(default_factory=list)
    domain_object_associations: list[DomainContextObjectAssociationResponse] = Field(
        default_factory=list
    )


class DomainContextRelationCreate(BaseModel):
    kind: str
    from_context_id: str
    to_context_id: str
    description: str | None = None


class DomainContextRelationUpdate(BaseModel):
    kind: str | None = None
    from_context_id: str | None = None
    to_context_id: str | None = None
    description: str | None = None


class DomainContextRelationResponse(BaseModel):
    id: str
    kind: str
    from_context_id: str
    from_context_name: str
    to_context_id: str
    to_context_name: str
    description: str | None = None
    created_at: object
    updated_at: object


CLUSTER_DNS_SUFFIXES = (".svc", ".svc.cluster.local")


def _normalize_relation_pair(kind: str, from_id: str, to_id: str) -> tuple[str, str]:
    if from_id == to_id:
        raise HTTPException(status_code=400, detail="A context cannot relate to itself")
    if kind in SYMMETRIC_RELATION_KINDS:
        left, right = sorted((from_id, to_id))
        return left, right
    return from_id, to_id


async def _to_relation_response(
    db: AsyncSession, row: DomainContextRelation
) -> DomainContextRelationResponse:
    from_ctx = await db.get(DomainContext, row.from_context_id)
    to_ctx = await db.get(DomainContext, row.to_context_id)
    return DomainContextRelationResponse(
        id=row.id,
        kind=row.kind,
        from_context_id=row.from_context_id,
        from_context_name=from_ctx.display_name if from_ctx else row.from_context_id,
        to_context_id=row.to_context_id,
        to_context_name=to_ctx.display_name if to_ctx else row.to_context_id,
        description=row.description,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _validate_base_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(
            status_code=400, detail="base_url must be an http(s) origin, e.g. http://backend:8200"
        )
    if parsed.query or parsed.fragment:
        raise HTTPException(status_code=400, detail="base_url must not carry a query or fragment")
    host = (parsed.hostname or "").lower()
    if host.endswith(CLUSTER_DNS_SUFFIXES) or ".svc." in host:
        # The sandbox has no cluster DNS; registering this as `http` would fail at the first call.
        raise HTTPException(
            status_code=400,
            detail=(
                f"'{host}' is a cluster-internal Service name — the function sandbox cannot resolve it. "
                "Register it with kind=k8s_service (cluster/namespace/service/port) instead."
            ),
        )
    return value.strip().rstrip("/")


def _validate_paths(paths: list[str]) -> list[str]:
    cleaned: list[str] = []
    for raw in paths:
        path = (raw or "").strip()
        if not path:
            continue
        if not path.startswith("/") or "://" in path:
            raise HTTPException(
                status_code=400,
                detail=f"allowed path {path!r} must be a path prefix starting with '/'",
            )
        if path not in cleaned:
            cleaned.append(path)
    if not cleaned:
        raise HTTPException(status_code=400, detail="At least one allowed path prefix is required")
    return cleaned


def _validate_base_path(value: str | None) -> str:
    path = (value or "").strip()
    if not path:
        return ""
    if "://" in path:
        raise HTTPException(status_code=400, detail="base_path must be a path, not a URL")
    return "/" + path.strip("/")


def _validate_auth(auth_kind: str, header_name: str | None) -> str | None:
    if auth_kind not in AUTH_KINDS:
        raise HTTPException(status_code=400, detail=f"auth_kind must be one of {AUTH_KINDS}")
    if auth_kind == "header":
        name = (header_name or "").strip()
        if not name:
            raise HTTPException(
                status_code=400, detail="auth_header_name is required for header auth"
            )
        return name
    if auth_kind == "hmac":
        # Signature header defaults to the one this project's receivers check.
        return (header_name or "").strip() or "X-OpenKMS-Signature"
    return None


def _validate_timeout(value: int) -> int:
    if value < 1 or value > MAX_TIMEOUT_SECONDS:
        raise HTTPException(
            status_code=400, detail=f"timeout_seconds must be between 1 and {MAX_TIMEOUT_SECONDS}"
        )
    return value


async def _validate_kind_fields(
    db: AsyncSession, values: dict
) -> dict:
    """Return the kind-specific fields to persist, or raise 400."""
    kind = values.get("kind") or "http"
    if kind not in SERVICE_KINDS:
        raise HTTPException(status_code=400, detail=f"kind must be one of {SERVICE_KINDS}")
    if kind == "http":
        base_url = (values.get("base_url") or "").strip()
        if not base_url:
            raise HTTPException(status_code=400, detail="http services need base_url")
        return {
            "kind": "http",
            "base_url": _validate_base_url(base_url),
            "cluster_id": None,
            "namespace": None,
            "service": None,
            "port": None,
            "base_path": _validate_base_path(values.get("base_path")),
        }

    cluster_id = (values.get("cluster_id") or "").strip()
    namespace = (values.get("namespace") or "").strip()
    service = (values.get("service") or "").strip()
    port = values.get("port")
    if not cluster_id:
        raise HTTPException(status_code=400, detail="k8s_service needs cluster_id")
    if not namespace or not service:
        raise HTTPException(status_code=400, detail="k8s_service needs namespace and service")
    if not isinstance(port, int) or not (0 < port < 65536):
        raise HTTPException(status_code=400, detail="k8s_service needs a port between 1 and 65535")
    try:
        validate_resource_name(namespace)
        validate_resource_name(service)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    cluster = await db.get(KubernetesCluster, cluster_id)
    if not cluster:
        raise HTTPException(status_code=400, detail="Unknown Kubernetes cluster")
    return {
        "kind": "k8s_service",
        "base_url": None,
        "cluster_id": cluster_id,
        "namespace": namespace,
        "service": service,
        "port": port,
        "base_path": _validate_base_path(values.get("base_path")),
    }


async def _function_references(db: AsyncSession) -> dict[str, list[DomainServiceConsumerRef]]:
    """api_name -> functions whose source calls `external(api_name)`.

    Both the published version and the newest version are scanned: a draft that drops the call does
    not make the published Function stop using the service.
    """
    functions = (await db.execute(select(OntologyFunction))).scalars().all()
    refs: dict[str, list[DomainServiceConsumerRef]] = {}
    for fn in functions:
        for name in external_service_names(*await function_sources(db, fn)):
            refs.setdefault(name, []).append(
                DomainServiceConsumerRef(
                    id=fn.id, api_name=fn.api_name, display_name=fn.display_name, kind="function"
                )
            )
    return refs


async def _action_references(
    db: AsyncSession,
) -> dict[str, list[DomainServiceConsumerRef]]:
    rows = (
        await db.execute(
            select(OntologyActionType).where(OntologyActionType.webhook_service_id.isnot(None))
        )
    ).scalars().all()
    refs: dict[str, list[DomainServiceConsumerRef]] = {}
    for action in rows:
        if action.webhook_service_id:
            refs.setdefault(action.webhook_service_id, []).append(
                DomainServiceConsumerRef(
                    id=action.id,
                    api_name=action.api_name,
                    display_name=action.display_name,
                    kind="action",
                )
            )
    return refs


async def _to_response(
    db: AsyncSession,
    service: DomainService,
    used_by: list[DomainServiceConsumerRef] | None = None,
) -> DomainServiceResponse:
    context = await db.get(DomainContext, service.context_id)
    return DomainServiceResponse(
        id=service.id,
        api_name=service.api_name,
        display_name=service.display_name,
        description=service.description,
        context_id=service.context_id,
        context_name=context.display_name if context else "未归类",
        kind=service.kind,
        base_url=service.base_url,
        cluster_id=service.cluster_id,
        namespace=service.namespace,
        service=service.service,
        port=service.port,
        base_path=service.base_path or "",
        auth_kind=service.auth_kind,
        auth_header_name=service.auth_header_name,
        has_secret=bool(service.secret_encrypted),
        allowed_paths=list(service.allowed_paths or []),
        timeout_seconds=service.timeout_seconds,
        used_by=used_by or [],
        created_at=service.created_at,
        updated_at=service.updated_at,
    )


async def _get_service(db: AsyncSession, service_id: str) -> DomainService:
    service = await db.get(DomainService, service_id)
    if not service:
        raise HTTPException(status_code=404, detail="Domain Service not found")
    return service


async def _get_service_by_name(db: AsyncSession, api_name: str) -> DomainService:
    service = (
        await db.execute(select(DomainService).where(DomainService.api_name == api_name))
    ).scalar_one_or_none()
    if not service:
        raise HTTPException(status_code=404, detail=f"Domain Service not found: {api_name}")
    return service


def _path_allowed(service: DomainService, path: str) -> bool:
    return any(path.startswith(prefix) for prefix in (service.allowed_paths or []))


def _auth_headers(service: DomainService, raw_body: bytes) -> dict[str, str]:
    """The credential the service expects, applied by whoever sends the request."""
    if service.auth_kind == "bearer" and service.secret_encrypted:
        return {"Authorization": f"Bearer {decrypt(service.secret_encrypted)}"}
    if service.auth_kind == "header" and service.secret_encrypted and service.auth_header_name:
        return {service.auth_header_name: decrypt(service.secret_encrypted)}
    if service.auth_kind == "hmac" and service.secret_encrypted:
        import hashlib
        import hmac as hmac_lib

        digest = hmac_lib.new(
            decrypt(service.secret_encrypted).encode("utf-8"), raw_body, hashlib.sha256
        ).hexdigest()
        header = service.auth_header_name or "X-OpenKMS-Signature"
        return {header: f"sha256={digest}"}
    return {}


async def _domain_objects_for_context(
    db: AsyncSession, context_id: str
) -> list[DomainContextObjectRef]:
    rows = (
        await db.execute(
            select(DomainContextObject)
            .where(DomainContextObject.context_id == context_id)
            .order_by(DomainContextObject.is_root.desc(), DomainContextObject.name)
        )
    ).scalars().all()
    return [
        DomainContextObjectRef(
            id=row.id,
            name=row.name,
            description=row.description,
            is_root=row.is_root,
        )
        for row in rows
    ]


async def _domain_object_associations_for_context(
    db: AsyncSession, context_id: str
) -> list[DomainContextObjectAssociationResponse]:
    from_obj = aliased(DomainContextObject)
    to_obj = aliased(DomainContextObject)
    rows = (
        await db.execute(
            select(DomainContextObjectAssociation, from_obj.name, to_obj.name)
            .join(from_obj, from_obj.id == DomainContextObjectAssociation.from_object_id)
            .join(to_obj, to_obj.id == DomainContextObjectAssociation.to_object_id)
            .where(DomainContextObjectAssociation.context_id == context_id)
            .order_by(DomainContextObjectAssociation.name, from_obj.name, to_obj.name)
        )
    ).all()
    return [
        DomainContextObjectAssociationResponse(
            id=row.id,
            context_id=row.context_id,
            from_object_id=row.from_object_id,
            from_object_name=from_name,
            to_object_id=row.to_object_id,
            to_object_name=to_name,
            name=row.name,
            description=row.description,
        )
        for row, from_name, to_name in rows
    ]


async def _domain_object_count(db: AsyncSession, context_id: str) -> int:
    return int(
        (
            await db.execute(
                select(func.count())
                .select_from(DomainContextObject)
                .where(DomainContextObject.context_id == context_id)
            )
        ).scalar_one()
    )


async def _service_count(db: AsyncSession, context_id: str) -> int:
    return int(
        (
            await db.execute(
                select(func.count(DomainService.id)).where(
                    DomainService.context_id == context_id
                )
            )
        ).scalar_one()
    )


async def _to_context_response(
    db: AsyncSession,
    context: DomainContext,
    *,
    include_domain_objects: bool = True,
    include_associations: bool = True,
) -> DomainContextResponse:
    domain_objects = (
        await _domain_objects_for_context(db, context.id) if include_domain_objects else []
    )
    associations = (
        await _domain_object_associations_for_context(db, context.id)
        if include_associations
        else []
    )
    domain_object_count = (
        len(domain_objects)
        if include_domain_objects
        else await _domain_object_count(db, context.id)
    )
    return DomainContextResponse(
        id=context.id,
        api_name=context.api_name,
        display_name=context.display_name,
        description=context.description,
        service_count=await _service_count(db, context.id),
        domain_object_count=domain_object_count,
        domain_objects=domain_objects,
        domain_object_associations=associations,
    )


@router.get("/contexts", response_model=list[DomainContextResponse])
async def list_domain_contexts(
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    contexts = (
        await db.execute(select(DomainContext).order_by(DomainContext.display_name))
    ).scalars().all()
    # Cards + Context Map need domain-object names; associations stay on the detail payload.
    return [
        await _to_context_response(
            db, context, include_domain_objects=True, include_associations=False
        )
        for context in contexts
    ]


@router.get("/contexts/{context_id}", response_model=DomainContextResponse)
async def get_domain_context(
    context_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    context = await db.get(DomainContext, context_id)
    if not context:
        raise HTTPException(status_code=404, detail="Domain context not found")
    return await _to_context_response(db, context)


@router.post("/contexts", response_model=DomainContextResponse, status_code=201)
async def create_domain_context(
    body: DomainContextCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    validate_api_name(body.api_name)
    if (
        await db.execute(select(DomainContext).where(DomainContext.api_name == body.api_name))
    ).scalar_one_or_none():
        raise HTTPException(status_code=400, detail=f"api_name {body.api_name!r} is already registered")
    payload = request.state.openkms_jwt_payload
    context = DomainContext(
        id=str(uuid.uuid4()),
        api_name=body.api_name,
        display_name=body.display_name.strip(),
        description=(body.description or "").strip() or None,
        created_by=payload.get("sub") if isinstance(payload.get("sub"), str) else None,
        created_by_name=str(payload.get("preferred_username") or payload.get("name") or "")[:256] or None,
    )
    db.add(context)
    await db.commit()
    await db.refresh(context)
    return await _to_context_response(db, context)


@router.patch("/contexts/{context_id}", response_model=DomainContextResponse)
async def update_domain_context(
    context_id: str,
    body: DomainContextUpdate,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    context = await db.get(DomainContext, context_id)
    if not context:
        raise HTTPException(status_code=404, detail="Domain context not found")
    if body.display_name is not None:
        context.display_name = body.display_name.strip()
    if body.description is not None:
        context.description = body.description.strip() or None
    await db.commit()
    await db.refresh(context)
    return await _to_context_response(db, context)


@router.post(
    "/contexts/{context_id}/objects",
    response_model=DomainContextObjectRef,
    status_code=201,
)
async def create_domain_context_object(
    context_id: str,
    body: DomainContextObjectCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    if not await db.get(DomainContext, context_id):
        raise HTTPException(status_code=404, detail="Domain context not found")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    existing = (
        await db.execute(
            select(DomainContextObject).where(
                DomainContextObject.context_id == context_id,
                DomainContextObject.name == name,
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=400,
            detail=f"Domain object {name!r} already exists in this context",
        )
    payload = request.state.openkms_jwt_payload
    row = DomainContextObject(
        id=str(uuid.uuid4()),
        context_id=context_id,
        name=name,
        description=(body.description or "").strip() or None,
        is_root=bool(body.is_root),
        created_by=payload.get("sub") if isinstance(payload.get("sub"), str) else None,
        created_by_name=str(payload.get("preferred_username") or payload.get("name") or "")[:256]
        or None,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return DomainContextObjectRef(
        id=row.id, name=row.name, description=row.description, is_root=row.is_root
    )


@router.patch(
    "/contexts/{context_id}/objects/{object_id}",
    response_model=DomainContextObjectRef,
)
async def update_domain_context_object(
    context_id: str,
    object_id: str,
    body: DomainContextObjectUpdate,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    row = await db.get(DomainContextObject, object_id)
    if not row or row.context_id != context_id:
        raise HTTPException(status_code=404, detail="Domain object not found")
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="name is required")
        clash = (
            await db.execute(
                select(DomainContextObject).where(
                    DomainContextObject.context_id == context_id,
                    DomainContextObject.name == name,
                    DomainContextObject.id != object_id,
                )
            )
        ).scalar_one_or_none()
        if clash:
            raise HTTPException(
                status_code=400,
                detail=f"Domain object {name!r} already exists in this context",
            )
        row.name = name
    if body.description is not None:
        row.description = body.description.strip() or None
    if body.is_root is not None:
        row.is_root = bool(body.is_root)
    await db.commit()
    await db.refresh(row)
    return DomainContextObjectRef(
        id=row.id, name=row.name, description=row.description, is_root=row.is_root
    )


@router.delete("/contexts/{context_id}/objects/{object_id}", status_code=204)
async def delete_domain_context_object(
    context_id: str,
    object_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    row = await db.get(DomainContextObject, object_id)
    if not row or row.context_id != context_id:
        raise HTTPException(status_code=404, detail="Domain object not found")
    await db.delete(row)
    await db.commit()


@router.post(
    "/contexts/{context_id}/associations",
    response_model=DomainContextObjectAssociationResponse,
    status_code=201,
)
async def create_domain_object_association(
    context_id: str,
    body: DomainContextObjectAssociationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    if not await db.get(DomainContext, context_id):
        raise HTTPException(status_code=404, detail="Domain context not found")
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name is required")
    from_obj = await db.get(DomainContextObject, body.from_object_id)
    to_obj = await db.get(DomainContextObject, body.to_object_id)
    if (
        not from_obj
        or not to_obj
        or from_obj.context_id != context_id
        or to_obj.context_id != context_id
    ):
        raise HTTPException(
            status_code=400,
            detail="Both domain objects must belong to this context",
        )
    clash = (
        await db.execute(
            select(DomainContextObjectAssociation).where(
                DomainContextObjectAssociation.context_id == context_id,
                DomainContextObjectAssociation.from_object_id == body.from_object_id,
                DomainContextObjectAssociation.to_object_id == body.to_object_id,
                DomainContextObjectAssociation.name == name,
            )
        )
    ).scalar_one_or_none()
    if clash:
        raise HTTPException(
            status_code=400,
            detail=f"Association {name!r} already exists between these objects",
        )
    payload = request.state.openkms_jwt_payload
    row = DomainContextObjectAssociation(
        id=str(uuid.uuid4()),
        context_id=context_id,
        from_object_id=body.from_object_id,
        to_object_id=body.to_object_id,
        name=name,
        description=(body.description or "").strip() or None,
        created_by=payload.get("sub") if isinstance(payload.get("sub"), str) else None,
        created_by_name=str(payload.get("preferred_username") or payload.get("name") or "")[:256]
        or None,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return DomainContextObjectAssociationResponse(
        id=row.id,
        context_id=row.context_id,
        from_object_id=row.from_object_id,
        from_object_name=from_obj.name,
        to_object_id=row.to_object_id,
        to_object_name=to_obj.name,
        name=row.name,
        description=row.description,
    )


@router.delete(
    "/contexts/{context_id}/associations/{association_id}",
    status_code=204,
)
async def delete_domain_object_association(
    context_id: str,
    association_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    row = await db.get(DomainContextObjectAssociation, association_id)
    if not row or row.context_id != context_id:
        raise HTTPException(status_code=404, detail="Association not found")
    await db.delete(row)
    await db.commit()


@router.get("/relations", response_model=list[DomainContextRelationResponse])
async def list_domain_context_relations(
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    rows = (
        await db.execute(select(DomainContextRelation).order_by(DomainContextRelation.created_at))
    ).scalars().all()
    return [await _to_relation_response(db, row) for row in rows]


@router.get(
    "/contexts/{context_id}/relations",
    response_model=list[DomainContextRelationResponse],
)
async def list_context_relations(
    context_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    if not await db.get(DomainContext, context_id):
        raise HTTPException(status_code=404, detail="Domain context not found")
    rows = (
        await db.execute(
            select(DomainContextRelation)
            .where(
                or_(
                    DomainContextRelation.from_context_id == context_id,
                    DomainContextRelation.to_context_id == context_id,
                )
            )
            .order_by(DomainContextRelation.created_at)
        )
    ).scalars().all()
    return [await _to_relation_response(db, row) for row in rows]


@router.post("/relations", response_model=DomainContextRelationResponse, status_code=201)
async def create_domain_context_relation(
    body: DomainContextRelationCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    if body.kind not in RELATION_KINDS:
        raise HTTPException(
            status_code=400,
            detail=f"kind must be one of: {', '.join(RELATION_KINDS)}",
        )
    from_id, to_id = _normalize_relation_pair(body.kind, body.from_context_id, body.to_context_id)
    if not await db.get(DomainContext, from_id) or not await db.get(DomainContext, to_id):
        raise HTTPException(status_code=400, detail="Unknown domain context")
    payload = request.state.openkms_jwt_payload
    row = DomainContextRelation(
        id=str(uuid.uuid4()),
        kind=body.kind,
        from_context_id=from_id,
        to_context_id=to_id,
        description=(body.description or "").strip() or None,
        created_by=payload.get("sub") if isinstance(payload.get("sub"), str) else None,
        created_by_name=str(payload.get("preferred_username") or payload.get("name") or "")[:256]
        or None,
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=400,
            detail="This relation already exists for the same pair and kind",
        ) from None
    await db.refresh(row)
    return await _to_relation_response(db, row)


@router.patch("/relations/{relation_id}", response_model=DomainContextRelationResponse)
async def update_domain_context_relation(
    relation_id: str,
    body: DomainContextRelationUpdate,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    row = await db.get(DomainContextRelation, relation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Relation not found")
    kind = body.kind if body.kind is not None else row.kind
    if kind not in RELATION_KINDS:
        raise HTTPException(
            status_code=400,
            detail=f"kind must be one of: {', '.join(RELATION_KINDS)}",
        )
    from_id = body.from_context_id if body.from_context_id is not None else row.from_context_id
    to_id = body.to_context_id if body.to_context_id is not None else row.to_context_id
    from_id, to_id = _normalize_relation_pair(kind, from_id, to_id)
    if not await db.get(DomainContext, from_id) or not await db.get(DomainContext, to_id):
        raise HTTPException(status_code=400, detail="Unknown domain context")
    row.kind = kind
    row.from_context_id = from_id
    row.to_context_id = to_id
    if body.description is not None:
        row.description = body.description.strip() or None
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=400,
            detail="This relation already exists for the same pair and kind",
        ) from None
    await db.refresh(row)
    return await _to_relation_response(db, row)


@router.delete("/relations/{relation_id}", status_code=204)
async def delete_domain_context_relation(
    relation_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    row = await db.get(DomainContextRelation, relation_id)
    if not row:
        raise HTTPException(status_code=404, detail="Relation not found")
    await db.delete(row)
    await db.commit()


@router.get("", response_model=list[DomainServiceResponse])
async def list_domain_services(
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    rows = (
        await db.execute(select(DomainService).order_by(DomainService.api_name))
    ).scalars().all()
    references = await _function_references(db)
    action_references = await _action_references(db)
    return [
        await _to_response(
            db,
            row,
            [*(references.get(row.api_name) or []), *(action_references.get(row.id) or [])],
        )
        for row in rows
    ]


@router.get("/k8s-clusters", response_model=list[K8sClusterOption])
async def list_cluster_options(
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    """Clusters a `k8s_service` entry can point at (id + name only; the picker needs no more)."""
    rows = (
        await db.execute(select(KubernetesCluster).order_by(KubernetesCluster.name))
    ).scalars().all()
    return [
        K8sClusterOption(id=r.id, name=r.name, default_namespace=r.default_namespace or "default")
        for r in rows
    ]


@router.post("", response_model=DomainServiceResponse, status_code=201)
async def create_domain_service(
    body: DomainServiceCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    validate_api_name(body.api_name)
    existing = await db.execute(
        select(DomainService).where(DomainService.api_name == body.api_name)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=400, detail=f"api_name {body.api_name!r} is already registered"
        )
    target = await _validate_kind_fields(db, body.model_dump())
    auth_header_name = _validate_auth(body.auth_kind, body.auth_header_name)
    if body.auth_kind != "none" and not (body.secret or "").strip():
        raise HTTPException(status_code=400, detail="A secret is required for this auth_kind")

    p = request.state.openkms_jwt_payload
    sub = p.get("sub")
    uname = p.get("preferred_username") or p.get("name")
    context = await db.get(DomainContext, body.context_id) if body.context_id else (
        await db.execute(
            select(DomainContext).where(DomainContext.api_name == "unassigned")
        )
    ).scalar_one_or_none()
    if not context:
        raise HTTPException(status_code=400, detail="Unknown domain context")
    service = DomainService(
        id=str(uuid.uuid4()),
        api_name=body.api_name,
        display_name=body.display_name.strip(),
        description=(body.description or "").strip() or None,
        context_id=context.id,
        auth_kind=body.auth_kind,
        auth_header_name=auth_header_name,
        secret_encrypted=encrypt(body.secret.strip()) if (body.secret or "").strip() else None,
        allowed_paths=_validate_paths(body.allowed_paths),
        timeout_seconds=_validate_timeout(body.timeout_seconds),
        created_by=sub if isinstance(sub, str) else None,
        created_by_name=str(uname)[:256] if isinstance(uname, str) and uname.strip() else None,
        **target,
    )
    db.add(service)
    await db.commit()
    await db.refresh(service)
    return await _to_response(db, service)


@router.patch("/{service_id}", response_model=DomainServiceResponse)
async def update_domain_service(
    service_id: str,
    body: DomainServiceUpdate,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    service = await _get_service(db, service_id)
    if body.display_name is not None:
        service.display_name = body.display_name.strip()
    if body.description is not None:
        service.description = body.description.strip() or None
    if body.context_id is not None:
        if not await db.get(DomainContext, body.context_id):
            raise HTTPException(status_code=400, detail="Unknown domain context")
        service.context_id = body.context_id

    target_fields = {
        "kind",
        "base_url",
        "cluster_id",
        "namespace",
        "service",
        "port",
        "base_path",
    }
    if any(getattr(body, f) is not None for f in target_fields - {"kind", "base_path"}):
        # Re-validate the *whole* target: switching kind must not leave the other kind's fields
        # behind, and half a coordinate pair is worse than a rejected edit.
        merged = {
            "kind": body.kind or service.kind,
            "base_url": body.base_url if body.base_url is not None else service.base_url,
            "cluster_id": body.cluster_id if body.cluster_id is not None else service.cluster_id,
            "namespace": body.namespace if body.namespace is not None else service.namespace,
            "service": body.service if body.service is not None else service.service,
            "port": body.port if body.port is not None else service.port,
            "base_path": body.base_path if body.base_path is not None else service.base_path,
        }
        for key, value in (await _validate_kind_fields(db, merged)).items():
            setattr(service, key, value)
    elif body.kind is not None:
        service.kind = body.kind
    elif body.base_path is not None:
        service.base_path = _validate_base_path(body.base_path)

    if body.auth_kind is not None:
        service.auth_kind = body.auth_kind
        service.auth_header_name = _validate_auth(body.auth_kind, body.auth_header_name)
        if body.auth_kind == "none":
            service.secret_encrypted = None
    elif body.auth_header_name is not None:
        service.auth_header_name = _validate_auth(service.auth_kind, body.auth_header_name)
    if body.secret is not None:
        service.secret_encrypted = encrypt(body.secret.strip()) if body.secret.strip() else None
    if service.auth_kind != "none" and not service.secret_encrypted:
        raise HTTPException(status_code=400, detail="A secret is required for this auth_kind")
    if body.allowed_paths is not None:
        service.allowed_paths = _validate_paths(body.allowed_paths)
    if body.timeout_seconds is not None:
        service.timeout_seconds = _validate_timeout(body.timeout_seconds)
    await db.commit()
    await db.refresh(service)
    return await _to_response(db, service)


@router.delete("/{service_id}", status_code=204)
async def delete_domain_service(
    service_id: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_WRITE)),
):
    service = await _get_service(db, service_id)
    await db.delete(service)
    await db.commit()


@router.post("/by-api-name/{api_name}/resolve", response_model=DomainServiceResolveResponse)
async def resolve_external_service(
    api_name: str,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    """Hand the runtime what it needs: URL + credential for `http`, a transport for `k8s_service`.

    For `k8s_service` no URL travels — only the marker that the backend makes the call — because the
    Service's DNS exists inside the cluster and the sandbox has no route to it.
    """
    service = await _get_service_by_name(db, api_name)
    return DomainServiceResolveResponse(
        api_name=service.api_name,
        kind=service.kind,
        transport="direct" if service.kind == "http" else "backend",
        base_url=service.base_url,
        base_path=service.base_path or "",
        auth_kind=service.auth_kind,
        auth_header_name=service.auth_header_name,
        secret=(
            decrypt(service.secret_encrypted)
            if service.secret_encrypted and service.kind == "http"
            else None
        ),
        allowed_paths=list(service.allowed_paths or []),
        timeout_seconds=service.timeout_seconds,
    )


@router.post("/by-api-name/{api_name}/call", response_model=DomainServiceCallResponse)
async def call_external_service(
    api_name: str,
    body: DomainServiceCallRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    _: None = Depends(require_any_permission(PERM_ONTOLOGY_READ)),
):
    """Make a `k8s_service` call through the cluster's kubeconfig.

    The sandbox cannot resolve a cluster Service, so this endpoint relays it. The allowlist is
    re-checked here (never trusted from the caller), the credential is applied here, and the request
    is recorded by the audit middleware like any other POST.
    """
    service = await _get_service_by_name(db, api_name)
    if service.kind != "k8s_service":
        raise HTTPException(
            status_code=400,
            detail="This service is called directly by the runtime; only k8s_service entries relay through the backend",
        )
    method = (body.method or "").upper()
    if method not in CALL_METHODS:
        raise HTTPException(status_code=400, detail=f"method must be one of {CALL_METHODS}")
    path = (body.path or "").strip()
    if "://" in path or not path.startswith("/"):
        raise HTTPException(status_code=400, detail="path must start with '/' and be relative")
    if not _path_allowed(service, path):
        raise HTTPException(
            status_code=400,
            detail=f"path {path!r} is not in the allowed prefixes {service.allowed_paths}",
        )

    cluster = await db.get(KubernetesCluster, service.cluster_id) if service.cluster_id else None
    if not cluster:
        raise HTTPException(status_code=400, detail="The service's Kubernetes cluster is missing")
    try:
        kubeconfig = decrypt(cluster.kubeconfig_encrypted)
    except Exception as e:
        raise HTTPException(status_code=500, detail="Failed to decrypt kubeconfig") from e

    raw_body = json.dumps(body.body).encode("utf-8") if body.body is not None else None
    headers = _auth_headers(service, raw_body or b"")
    identity = identity_headers(getattr(request.state, "openkms_jwt_payload", None) or {})
    options = cluster.options or {}
    try:
        status, _headers, payload = await proxy_service_async(
            kubeconfig,
            method=method,
            namespace=str(service.namespace),
            service=str(service.service),
            port=int(service.port or 0),
            extra_path=join_proxy_path(service.base_path, path),
            query=[(k, str(v)) for k, v in (body.query or {}).items() if v is not None],
            body=raw_body,
            content_type="application/json" if raw_body is not None else None,
            identity={**identity, **headers},
            insecure_skip_tls_verify=bool(options.get("insecure_skip_tls_verify")),
            api_server=cluster.api_server,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Service call failed: {e}") from e

    parsed: object | None
    try:
        parsed = json.loads(payload) if payload else None
    except json.JSONDecodeError:
        parsed = {"text": payload.decode("utf-8", errors="replace")[:4000]}
    return DomainServiceCallResponse(status=status, body=parsed)
