"""Knowledge Extractor: candidate queue, manual add, revise and decisions."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_permission
from app.api.knowledge_extractor.common import (
    actor_info,
    candidate_response,
    candidate_visible,
    load_run,
    readable_run_item_ids,
)
from app.database import get_db
from app.models.knowledge_extractor import KnowledgeExtractorCandidate
from app.schemas.knowledge_extractor import (
    CandidateDecision,
    CandidateListResponse,
    CandidateManualCreate,
    CandidateResponse,
    CandidateRevise,
)
from app.services.identity.acl.caller import Caller
from app.services.identity.permissions.permission_catalog import (
    PERM_KNOWLEDGE_EXTRACTOR_READ,
    PERM_KNOWLEDGE_EXTRACTOR_REVIEW,
)
from app.services.knowledge_extractor import review
from app.services.knowledge_extractor.review import BlockingIssuesError, ReviewError

router = APIRouter(tags=["knowledge-extractor"])


def _actor(request: Request) -> dict[str, Any]:
    info = actor_info(request)
    return {
        "user_id": info["sub"],
        "name": info["name"],
        "via": info["via"],
        "api_key_id": info["api_key_id"],
    }


def _has_issue(candidate: KnowledgeExtractorCandidate) -> bool:
    return any(not c.get("ok") for c in (candidate.checks or []))


async def _load_candidate(
    db: AsyncSession, candidate_id: str
) -> KnowledgeExtractorCandidate:
    cand = await db.get(KnowledgeExtractorCandidate, candidate_id)
    if not cand:
        raise HTTPException(status_code=404, detail="candidate not found")
    return cand


async def _ensure_visible(
    db: AsyncSession, request: Request, cand: KnowledgeExtractorCandidate
) -> None:
    if cand.run_item_id is None:
        return
    readable, _ = await readable_run_item_ids(db, Caller.from_request(request), cand.run_id)
    if not candidate_visible(cand, readable):
        raise HTTPException(status_code=403, detail="the source of this candidate is not readable")


@router.get(
    "/runs/{run_id}/candidates",
    response_model=CandidateListResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def list_candidates_route(
    run_id: str,
    request: Request,
    status: str | None = Query(default=None),
    kind: str | None = Query(default=None),
    has_issue: bool | None = Query(default=None),
    run_item_id: str | None = Query(default=None),
    source: str | None = Query(default=None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    run = await load_run(db, run_id)
    stmt = select(KnowledgeExtractorCandidate).where(KnowledgeExtractorCandidate.run_id == run.id)
    if status:
        stmt = stmt.where(KnowledgeExtractorCandidate.status == status)
    if kind:
        stmt = stmt.where(KnowledgeExtractorCandidate.kind == kind)
    if run_item_id:
        stmt = stmt.where(KnowledgeExtractorCandidate.run_item_id == run_item_id)
    if source:
        stmt = stmt.where(KnowledgeExtractorCandidate.source == source)
    rows = (
        await db.execute(
            stmt.order_by(
                KnowledgeExtractorCandidate.run_item_id,
                KnowledgeExtractorCandidate.created_at,
                KnowledgeExtractorCandidate.id,
            )
        )
    ).scalars().all()
    readable, _ = await readable_run_item_ids(db, Caller.from_request(request), run.id)
    visible = [row for row in rows if candidate_visible(row, readable)]
    if has_issue is not None:
        visible = [row for row in visible if _has_issue(row) == has_issue]
    total = len(visible)
    page = visible[offset : offset + limit]
    return CandidateListResponse(items=[candidate_response(row) for row in page], total=total)


@router.post(
    "/runs/{run_id}/candidates",
    response_model=CandidateResponse,
    status_code=201,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_REVIEW))],
)
async def create_manual_candidate_route(
    run_id: str,
    request: Request,
    body: CandidateManualCreate,
    db: AsyncSession = Depends(get_db),
):
    run = await load_run(db, run_id)
    try:
        cand = await review.create_manual_candidate(db, run, body, actor=_actor(request))
    except ReviewError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    await db.commit()
    await db.refresh(cand)
    return candidate_response(cand)


@router.get(
    "/candidates/{candidate_id}",
    response_model=CandidateResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def get_candidate_route(
    candidate_id: str, request: Request, db: AsyncSession = Depends(get_db)
):
    cand = await _load_candidate(db, candidate_id)
    await _ensure_visible(db, request, cand)
    return candidate_response(cand)


@router.put(
    "/candidates/{candidate_id}",
    response_model=CandidateResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_REVIEW))],
)
async def revise_candidate_route(
    candidate_id: str,
    request: Request,
    body: CandidateRevise,
    db: AsyncSession = Depends(get_db),
):
    cand = await _load_candidate(db, candidate_id)
    await _ensure_visible(db, request, cand)
    run = await load_run(db, cand.run_id)
    try:
        cand = await review.revise_candidate(db, run, cand, body, actor=_actor(request))
    except ReviewError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    await db.commit()
    await db.refresh(cand)
    return candidate_response(cand)


@router.post(
    "/candidates/{candidate_id}/decision",
    response_model=CandidateResponse,
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_REVIEW))],
)
async def decide_candidate_route(
    candidate_id: str,
    request: Request,
    body: CandidateDecision,
    db: AsyncSession = Depends(get_db),
):
    cand = await _load_candidate(db, candidate_id)
    await _ensure_visible(db, request, cand)
    run = await load_run(db, cand.run_id)
    try:
        cand = await review.decide_candidate(db, run, cand, body, actor=_actor(request))
    except BlockingIssuesError as e:
        raise HTTPException(
            status_code=409,
            detail={"message": str(e), "issues": e.issues},
        ) from e
    except ReviewError as e:
        status = 400 if "override_reason" in str(e) else 409
        raise HTTPException(status_code=status, detail=str(e)) from e
    await db.commit()
    await db.refresh(cand)
    return candidate_response(cand)
