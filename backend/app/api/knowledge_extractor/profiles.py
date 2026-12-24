"""Knowledge Extractor: profiles and starting runs."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_permission
from app.api.knowledge_extractor.common import (
    actor_info,
    ensure_channel_readable,
    load_profile,
)
from app.database import get_db
from app.jobs.defer import defer_task
from app.jobs.extraction import extract_item_task
from app.models.knowledge_extractor import KnowledgeExtractorProfile, KnowledgeExtractorRun
from app.schemas.knowledge_extractor import (
    ProfileCreate,
    ProfileResponse,
    ProfileUpdate,
    RunCreate,
    RunResponse,
    RunSummaryResponse,
)
from app.services.identity.acl.caller import Caller
from app.services.identity.permissions.permission_catalog import (
    PERM_KNOWLEDGE_EXTRACTOR_CONFIGURE,
    PERM_KNOWLEDGE_EXTRACTOR_READ,
)
from app.services.knowledge_extractor.extraction import load_chat_model
from app.services.knowledge_extractor.profiles import (
    MappingValidationError,
    create_profile,
    profile_response,
    update_profile,
)
from app.services.knowledge_extractor.runs import RunError, create_run, run_response, run_summary

router = APIRouter(tags=["knowledge-extractor"])


async def _ensure_model(db: AsyncSession, model_id: str | None) -> None:
    if not model_id:
        return
    try:
        await load_chat_model(db, model_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.get(
    "/profiles",
    response_model=list[ProfileResponse],
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def list_profiles(db: AsyncSession = Depends(get_db)):
    rows = (
        await db.execute(
            select(KnowledgeExtractorProfile).order_by(KnowledgeExtractorProfile.updated_at.desc())
        )
    ).scalars().all()
    return [await profile_response(db, profile) for profile in rows]


@router.post(
    "/profiles",
    response_model=ProfileResponse,
    status_code=201,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_CONFIGURE))],
)
async def create_profile_route(
    request: Request, body: ProfileCreate, db: AsyncSession = Depends(get_db)
):
    caller = Caller.from_request(request)
    await ensure_channel_readable(db, caller, body.source_kind, body.source_channel_id)
    await _ensure_model(db, body.model_id)
    actor = actor_info(request)
    try:
        profile = await create_profile(
            db, body, actor_sub=actor["sub"], actor_name=actor["name"]
        )
    except MappingValidationError as e:
        raise HTTPException(status_code=400, detail={"errors": e.errors}) from e
    await db.commit()
    await db.refresh(profile)
    return await profile_response(db, profile)


@router.get(
    "/profiles/{profile_id}",
    response_model=ProfileResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def get_profile_route(profile_id: str, db: AsyncSession = Depends(get_db)):
    profile = await load_profile(db, profile_id)
    return await profile_response(db, profile)


@router.put(
    "/profiles/{profile_id}",
    response_model=ProfileResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_CONFIGURE))],
)
async def update_profile_route(
    request: Request,
    profile_id: str,
    body: ProfileUpdate,
    db: AsyncSession = Depends(get_db),
):
    profile = await load_profile(db, profile_id)
    if body.source_kind is not None or body.source_channel_id is not None:
        kind = body.source_kind or profile.source_kind
        channel_id = body.source_channel_id or profile.source_channel_id
        await ensure_channel_readable(db, Caller.from_request(request), kind, channel_id)
    if body.model_id is not None:
        await _ensure_model(db, body.model_id)
    try:
        profile = await update_profile(db, profile, body)
    except MappingValidationError as e:
        raise HTTPException(status_code=400, detail={"errors": e.errors}) from e
    await db.commit()
    await db.refresh(profile)
    return await profile_response(db, profile)


@router.delete(
    "/profiles/{profile_id}",
    status_code=204,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_CONFIGURE))],
)
async def delete_profile_route(profile_id: str, db: AsyncSession = Depends(get_db)):
    profile = await load_profile(db, profile_id)
    await db.delete(profile)
    await db.commit()


@router.get(
    "/profiles/{profile_id}/runs",
    response_model=list[RunSummaryResponse],
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def list_runs_route(profile_id: str, db: AsyncSession = Depends(get_db)):
    await load_profile(db, profile_id)
    rows = (
        await db.execute(
            select(KnowledgeExtractorRun)
            .where(KnowledgeExtractorRun.profile_id == profile_id)
            .order_by(KnowledgeExtractorRun.created_at.desc())
        )
    ).scalars().all()
    return [run_summary(r) for r in rows]


@router.post(
    "/profiles/{profile_id}/runs",
    response_model=RunResponse,
    status_code=201,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_CONFIGURE))],
)
async def create_run_route(
    request: Request,
    profile_id: str,
    body: RunCreate,
    db: AsyncSession = Depends(get_db),
):
    profile = await load_profile(db, profile_id)
    caller = Caller.from_request(request)
    channel = await ensure_channel_readable(db, caller, profile.source_kind, profile.source_channel_id)
    model_id = profile.model_id or getattr(channel, "extraction_model_id", None)
    if not model_id:
        raise HTTPException(
            status_code=400,
            detail="no extraction model configured: set one on the profile or on the channel",
        )
    try:
        model = await load_chat_model(db, str(model_id))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    actor = actor_info(request)
    try:
        run, item_ids = await create_run(
            db,
            profile,
            body,
            model_id=model.id,
            model_name=model.name or model.model_name,
            actor_sub=actor["sub"],
            actor_name=actor["name"],
            actor_via=actor["via"],
        )
    except RunError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    await db.commit()
    await db.refresh(run)
    try:
        for item_id in item_ids:
            await defer_task(extract_item_task, run_id=run.id, item_id=item_id)
    except Exception as e:  # noqa: BLE001
        run = await db.get(KnowledgeExtractorRun, run.id)
        if run is not None:
            run.status = "failed"
            run.error = f"could not enqueue extraction: {e}"[:1000]
            await db.commit()
        raise HTTPException(status_code=503, detail="could not enqueue extraction") from e
    return await run_response(db, run)
