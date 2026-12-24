"""Knowledge Extractor: candidate queue, manual add, revise and decisions."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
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
from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRunItem,
)
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.schemas.knowledge_extractor import (
    CandidateDecision,
    CandidateListResponse,
    CandidateManualCreate,
    CandidateResponse,
    CandidateRevise,
)
from app.services.identity.permissions.permission_catalog import (
    PERM_KNOWLEDGE_EXTRACTOR_READ,
    PERM_KNOWLEDGE_EXTRACTOR_REVIEW,
)
from app.services.knowledge_extractor.apply import fresh_checks
from app.services.knowledge_extractor.checks import has_blocking_issue
from app.services.knowledge_extractor.extraction import (
    _read_object_props,
    load_source_content,
    locate_quote,
)

router = APIRouter(tags=["knowledge-extractor"])


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _actor(request: Request) -> dict[str, Any]:
    info = actor_info(request)
    return {
        "user_id": info["sub"],
        "name": info["name"],
        "via": info["via"],
        "api_key_id": info["api_key_id"],
    }


def _append_history(candidate: KnowledgeExtractorCandidate, entry: dict[str, Any]) -> None:
    history = list(candidate.history or [])
    history.append(entry)
    candidate.history = history


def _has_issue(candidate: KnowledgeExtractorCandidate) -> bool:
    return any(not c.get("ok") for c in (candidate.checks or []))


async def _load_candidate(
    db: AsyncSession, candidate_id: str, request: Request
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
    from app.services.identity.acl.caller import Caller

    readable, _ = await readable_run_item_ids(
        db, Caller.from_request(request), cand.run_id
    )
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
    from app.services.identity.acl.caller import Caller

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
    if run.status != "ready":
        raise HTTPException(status_code=409, detail="candidates can only be added to a ready run")
    actor = _actor(request)
    evidence: dict[str, Any] | None = None
    if body.quote and body.quote.strip():
        if not body.run_item_id:
            raise HTTPException(
                status_code=400, detail="choose a source document when adding a quote"
            )
        item = await db.get(KnowledgeExtractorRunItem, body.run_item_id)
        if not item or item.run_id != run.id:
            raise HTTPException(status_code=400, detail="run item not found in this run")
        loaded = await load_source_content(db, item.source_kind, item.source_id)
        markdown = loaded[1] if loaded else ""
        located = locate_quote(markdown, body.quote.strip())
        evidence = {
            "quote": body.quote.strip(),
            "start": located[0] if located else None,
            "end": located[1] if located else None,
        }
    elif body.run_item_id:
        item = await db.get(KnowledgeExtractorRunItem, body.run_item_id)
        if not item or item.run_id != run.id:
            raise HTTPException(status_code=400, detail="run item not found in this run")

    if body.kind == "object":
        ot = await db.get(ObjectType, body.type_id)
        if not ot:
            raise HTTPException(status_code=400, detail="object type not found")
        data = {"properties": dict((body.data or {}).get("properties") or {})}
        cand = KnowledgeExtractorCandidate(
            id=uuid.uuid4().hex,
            run_id=run.id,
            run_item_id=body.run_item_id,
            kind="object",
            type_id=body.type_id,
            data=data,
            evidence=evidence,
            checks=[],
            source="manual",
            status="pending",
            history=[],
        )
    elif body.kind == "link":
        if not body.link_source_ref or not body.link_target_ref:
            raise HTTPException(status_code=400, detail="link candidate needs both endpoints")
        cand = KnowledgeExtractorCandidate(
            id=uuid.uuid4().hex,
            run_id=run.id,
            run_item_id=body.run_item_id,
            kind="link",
            type_id=body.type_id,
            data={},
            link_source_ref=body.link_source_ref,
            link_target_ref=body.link_target_ref,
            evidence=evidence,
            checks=[],
            source="manual",
            status="pending",
            history=[],
        )
    else:
        at = await db.get(OntologyActionType, body.type_id)
        if not at:
            raise HTTPException(status_code=400, detail="action type not found")
        ot = await db.get(ObjectType, at.object_type_id)
        target = body.action_target
        before_values = None
        if at.rule_type != "object_create":
            if not target or target.get("kind") != "existing" or not ot:
                raise HTTPException(
                    status_code=400, detail="action candidate needs an existing target object"
                )
            before_values = await _read_object_props(db, ot, str(target.get("object_id")))
        cand = KnowledgeExtractorCandidate(
            id=uuid.uuid4().hex,
            run_id=run.id,
            run_item_id=body.run_item_id,
            kind="action",
            type_id=body.type_id,
            data={"params": dict((body.data or {}).get("params") or {})},
            action_target=target,
            before_values=before_values,
            evidence=evidence,
            checks=[],
            source="manual",
            status="pending",
            history=[],
        )
    db.add(cand)
    await db.flush()
    cand.checks = await fresh_checks(db, run, cand)
    _append_history(
        cand,
        {"at": _now().isoformat(), "actor": actor, "action": "create", "reason": "manual candidate"},
    )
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
    cand = await _load_candidate(db, candidate_id, request)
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
    cand = await _load_candidate(db, candidate_id, request)
    await _ensure_visible(db, request, cand)
    if cand.status not in ("pending", "accepted"):
        raise HTTPException(
            status_code=409, detail=f"candidate is {cand.status}; only pending or accepted can be revised"
        )
    run = await load_run(db, cand.run_id)
    actor = _actor(request)
    before = {
        "data": cand.data,
        "link_source_ref": cand.link_source_ref,
        "link_target_ref": cand.link_target_ref,
        "action_target": cand.action_target,
    }
    if body.data is not None:
        merged = dict(cand.data or {})
        merged.update(body.data)
        cand.data = merged
        if cand.kind == "action" and isinstance(body.data.get("params"), dict):
            cand.before_values = await _refresh_before_values(db, cand)
    if body.link_source_ref is not None:
        cand.link_source_ref = body.link_source_ref
    if body.link_target_ref is not None:
        cand.link_target_ref = body.link_target_ref
    if body.action_target is not None:
        cand.action_target = body.action_target
        cand.before_values = await _refresh_before_values(db, cand)
    cand.status = "pending"
    cand.decision = None
    if cand.kind == "object":
        props = dict((cand.data or {}).get("properties") or {})
        ot = await db.get(ObjectType, cand.type_id)
        if ot:
            from app.services.knowledge_extractor.mapping import object_key_properties
            from app.services.ontology_manager.object_neo4j_store import encode_object_id

            keys = object_key_properties(ot)
            if keys and all(props.get(k) not in (None, "") for k in keys):
                cand.key_value = encode_object_id([props[k] for k in keys])
            else:
                cand.key_value = None
            cand.resolved_object_id = None
    cand.checks = await fresh_checks(db, run, cand)
    _append_history(
        cand,
        {
            "at": _now().isoformat(),
            "actor": actor,
            "action": "revise",
            "before": before,
            "after": {
                "data": cand.data,
                "link_source_ref": cand.link_source_ref,
                "link_target_ref": cand.link_target_ref,
                "action_target": cand.action_target,
            },
            "reason": body.reason,
        },
    )
    await db.commit()
    await db.refresh(cand)
    return candidate_response(cand)


async def _refresh_before_values(
    db: AsyncSession, cand: KnowledgeExtractorCandidate
) -> dict[str, Any] | None:
    at = await db.get(OntologyActionType, cand.type_id)
    if not at or at.rule_type == "object_create":
        return None
    target = cand.action_target or {}
    if target.get("kind") == "existing":
        ot = await db.get(ObjectType, at.object_type_id)
        if ot:
            return await _read_object_props(db, ot, str(target.get("object_id")))
    return None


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
    cand = await _load_candidate(db, candidate_id, request)
    await _ensure_visible(db, request, cand)
    if cand.status not in ("pending", "accepted"):
        raise HTTPException(
            status_code=409, detail=f"candidate is {cand.status}; it cannot be decided any more"
        )
    actor = _actor(request)
    if body.action == "accept":
        blocking = has_blocking_issue(cand.checks or [])
        if blocking and not body.override:
            raise HTTPException(
                status_code=409,
                detail={
                    "message": "candidate has blocking issues",
                    "issues": [c for c in blocking],
                },
            )
        if blocking and body.override and not (body.override_reason or "").strip():
            raise HTTPException(status_code=400, detail="override_reason is required to accept with issues")
        cand.status = "accepted"
    else:
        cand.status = "rejected"
    cand.decision = {
        "action": body.action,
        "reason": body.reason,
        "scope": body.scope,
        "override": bool(body.override and body.action == "accept"),
        "override_reason": body.override_reason,
        "actor": actor,
        "at": _now().isoformat(),
    }
    _append_history(
        cand,
        {
            "at": _now().isoformat(),
            "actor": actor,
            "action": body.action,
            "reason": body.reason,
            "scope": body.scope,
            "override": cand.decision["override"],
        },
    )
    await db.flush()
    await _recheck_dependents(db, cand)
    await db.commit()
    await db.refresh(cand)
    return candidate_response(cand)


async def _recheck_dependents(
    db: AsyncSession, decided: KnowledgeExtractorCandidate
) -> None:
    """Re-evaluate link/action candidates that reference `decided` (orphan link after a rejection)."""
    run = await load_run(db, decided.run_id)
    rows = (
        await db.execute(
            select(KnowledgeExtractorCandidate).where(
                KnowledgeExtractorCandidate.run_id == run.id,
                KnowledgeExtractorCandidate.status.in_(["pending", "accepted"]),
            )
        )
    ).scalars().all()
    for row in rows:
        if row.id == decided.id:
            continue
        refs = [
            row.link_source_ref or {},
            row.link_target_ref or {},
            row.action_target or {},
        ]
        if any(ref.get("candidate_id") == decided.id for ref in refs):
            row.checks = await fresh_checks(db, run, row)
