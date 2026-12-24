"""Knowledge Extractor: run detail, apply and revert."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_permission
from app.api.knowledge_extractor.common import actor_info, load_run
from app.database import get_db
from app.schemas.knowledge_extractor import ApplyResponse, RevertResponse, RunResponse
from app.services.identity.acl.caller import Caller
from app.services.identity.permissions.permission_catalog import (
    PERM_KNOWLEDGE_EXTRACTOR_READ,
    PERM_KNOWLEDGE_EXTRACTOR_REVIEW,
    PERM_ONTOLOGY_WRITE,
)
from app.services.knowledge_extractor.apply import ApplyBlocked, apply_run, revert_run
from app.services.knowledge_extractor.runs import run_response
from app.services.knowledge_extractor.sources import readable_sources

router = APIRouter(tags=["knowledge-extractor"])


@router.get(
    "/runs/{run_id}",
    response_model=RunResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def get_run_route(run_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    run = await load_run(db, run_id)
    response = await run_response(db, run)
    caller = Caller.from_request(request)
    allowed = await readable_sources(
        db, caller, [(item.source_kind, item.source_id) for item in response.items]
    )
    response.items = [
        item for item in response.items if (item.source_kind, item.source_id) in allowed
    ]
    return response


@router.post(
    "/runs/{run_id}/apply",
    response_model=ApplyResponse,
    dependencies=[
        Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_REVIEW)),
        Depends(require_permission(PERM_ONTOLOGY_WRITE)),
    ],
)
async def apply_run_route(run_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    run = await load_run(db, run_id)
    actor = actor_info(request)
    caller_token = getattr(request.state, "openkms_auth_token", None) or ""
    try:
        result = await apply_run(
            db,
            run,
            actor_sub=actor["sub"],
            actor_name=actor["name"],
            actor_via=actor["via"],
            caller=Caller.from_request(request),
            caller_token=caller_token,
        )
    except ApplyBlocked as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    return ApplyResponse(**result)


@router.post(
    "/runs/{run_id}/revert",
    response_model=RevertResponse,
    dependencies=[
        Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_REVIEW)),
        Depends(require_permission(PERM_ONTOLOGY_WRITE)),
    ],
)
async def revert_run_route(run_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    run = await load_run(db, run_id)
    actor = actor_info(request)
    try:
        result = await revert_run(
            db,
            run,
            actor_sub=actor["sub"],
            actor_name=actor["name"],
            actor_via=actor["via"],
            caller=Caller.from_request(request),
        )
    except ApplyBlocked as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    return RevertResponse(**result)
