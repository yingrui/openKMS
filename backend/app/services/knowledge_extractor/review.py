"""Candidate review operations: manual creation, revision, decisions and dependent re-checks."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
)
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.schemas.knowledge_extractor import (
    CandidateDecision,
    CandidateManualCreate,
    CandidateRevise,
)
from app.services.knowledge_extractor.apply import fresh_checks
from app.services.knowledge_extractor.checks import has_blocking_issue
from app.services.knowledge_extractor.context import read_object_props
from app.services.knowledge_extractor.sources import load_source_content
from app.services.knowledge_extractor.mapping import object_key_properties
from app.services.knowledge_extractor.text import locate_quote
from app.services.ontology_manager.object_neo4j_store import encode_object_id


class ReviewError(ValueError):
    """A review request that cannot be honoured; the API maps it to 400/409."""


class BlockingIssuesError(ReviewError):
    def __init__(self, issues: list[dict[str, Any]]) -> None:
        super().__init__("candidate has blocking issues")
        self.issues = issues


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _append_history(candidate: KnowledgeExtractorCandidate, entry: dict[str, Any]) -> None:
    history = list(candidate.history or [])
    history.append(entry)
    candidate.history = history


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
            return await read_object_props(db, ot, str(target.get("object_id")))
    return None


async def _manual_evidence(
    db: AsyncSession, run: KnowledgeExtractorRun, body: CandidateManualCreate
) -> dict[str, Any] | None:
    if body.quote and body.quote.strip():
        if not body.run_item_id:
            raise ReviewError("choose a source document when adding a quote")
        item = await db.get(KnowledgeExtractorRunItem, body.run_item_id)
        if not item or item.run_id != run.id:
            raise ReviewError("run item not found in this run")
        loaded = await load_source_content(db, item.source_kind, item.source_id)
        markdown = loaded[1] if loaded else ""
        located = locate_quote(markdown, body.quote.strip())
        return {
            "quote": body.quote.strip(),
            "start": located[0] if located else None,
            "end": located[1] if located else None,
        }
    if body.run_item_id:
        item = await db.get(KnowledgeExtractorRunItem, body.run_item_id)
        if not item or item.run_id != run.id:
            raise ReviewError("run item not found in this run")
    return None


async def create_manual_candidate(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    body: CandidateManualCreate,
    *,
    actor: dict[str, Any],
) -> KnowledgeExtractorCandidate:
    if run.status != "ready":
        raise ReviewError("candidates can only be added to a ready run")
    evidence = await _manual_evidence(db, run, body)

    if body.kind == "object":
        if not await db.get(ObjectType, body.type_id):
            raise ReviewError("object type not found")
        data: dict[str, Any] = {"properties": dict((body.data or {}).get("properties") or {})}
        extra: dict[str, Any] = {}
    elif body.kind == "link":
        if not body.link_source_ref or not body.link_target_ref:
            raise ReviewError("link candidate needs both endpoints")
        data = {}
        extra = {
            "link_source_ref": body.link_source_ref,
            "link_target_ref": body.link_target_ref,
        }
    else:
        at = await db.get(OntologyActionType, body.type_id)
        if not at:
            raise ReviewError("action type not found")
        target = body.action_target
        before_values = None
        if at.rule_type != "object_create":
            ot = await db.get(ObjectType, at.object_type_id)
            if not target or target.get("kind") != "existing" or not ot:
                raise ReviewError("action candidate needs an existing target object")
            before_values = await read_object_props(db, ot, str(target.get("object_id")))
        data = {"params": dict((body.data or {}).get("params") or {})}
        extra = {"action_target": target, "before_values": before_values}

    cand = KnowledgeExtractorCandidate(
        id=uuid.uuid4().hex,
        run_id=run.id,
        run_item_id=body.run_item_id,
        kind=body.kind,
        type_id=body.type_id,
        data=data,
        evidence=evidence,
        checks=[],
        source="manual",
        status="pending",
        history=[],
        **extra,
    )
    db.add(cand)
    await db.flush()
    cand.checks = await fresh_checks(db, run, cand)
    _append_history(
        cand,
        {"at": _now().isoformat(), "actor": actor, "action": "create", "reason": "manual candidate"},
    )
    await db.flush()
    return cand


def _revise_object_state(cand: KnowledgeExtractorCandidate, ot: ObjectType | None) -> None:
    if not ot:
        return
    props = dict((cand.data or {}).get("properties") or {})
    keys = object_key_properties(ot)
    if keys and all(props.get(k) not in (None, "") for k in keys):
        cand.key_value = encode_object_id([props[k] for k in keys])
    else:
        cand.key_value = None
    cand.resolved_object_id = None


async def revise_candidate(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    cand: KnowledgeExtractorCandidate,
    body: CandidateRevise,
    *,
    actor: dict[str, Any],
) -> KnowledgeExtractorCandidate:
    if cand.status not in ("pending", "accepted"):
        raise ReviewError(
            f"candidate is {cand.status}; only pending or accepted can be revised"
        )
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
        _revise_object_state(cand, await db.get(ObjectType, cand.type_id))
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
    await db.flush()
    return cand


async def recheck_dependents(
    db: AsyncSession, run: KnowledgeExtractorRun, decided: KnowledgeExtractorCandidate
) -> None:
    """Re-evaluate link/action candidates that reference `decided` (orphan link after a rejection)."""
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


async def decide_candidate(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    cand: KnowledgeExtractorCandidate,
    body: CandidateDecision,
    *,
    actor: dict[str, Any],
) -> KnowledgeExtractorCandidate:
    if cand.status not in ("pending", "accepted"):
        raise ReviewError(f"candidate is {cand.status}; it cannot be decided any more")
    if body.action == "accept":
        blocking = has_blocking_issue(cand.checks or [])
        if blocking and not body.override:
            raise BlockingIssuesError(blocking)
        if blocking and body.override and not (body.override_reason or "").strip():
            raise ReviewError("override_reason is required to accept with issues")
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
    await recheck_dependents(db, run, cand)
    await db.flush()
    return cand
