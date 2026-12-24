"""Shared helpers for applying and reverting Knowledge Extractor candidates."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import delete as sa_delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
    KnowledgeExtractorSource,
)
from app.models.ontology_function import OntologyActionType
from app.services.identity.acl.caller import Caller
from app.services.identity.acl.resource_acl_constants import PERM_WRITE, RT_LINK_TYPE, RT_OBJECT_TYPE
from app.services.identity.acl.resource_guard import resource_allowed
from app.services.knowledge_extractor.checks import CheckContext, evaluate_candidate
from app.services.knowledge_extractor.context import (
    extend_context_from_candidates,
    load_type_context,
)

class ApplyBlocked(ValueError):
    pass


def now() -> datetime:
    return datetime.now(timezone.utc)


def actor_entry(sub: str | None, name: str | None, via: str | None) -> dict[str, Any]:
    return {"user_id": sub, "name": name, "via": via}


def append_history(candidate: KnowledgeExtractorCandidate, entry: dict[str, Any]) -> None:
    candidate.history = [*(candidate.history or []), entry]


async def write_source(
    db: AsyncSession,
    *,
    run: KnowledgeExtractorRun,
    candidate: KnowledgeExtractorCandidate,
    target_kind: str,
    target_type_id: str,
    target_id: str,
    actor_sub: str | None,
) -> None:
    if not candidate.run_item_id:
        return
    item = await db.get(KnowledgeExtractorRunItem, candidate.run_item_id)
    if not item:
        return
    evidence = candidate.evidence or {}
    db.add(
        KnowledgeExtractorSource(
            id=uuid.uuid4().hex,
            run_id=run.id,
            candidate_id=candidate.id,
            target_kind=target_kind,
            target_type_id=target_type_id,
            target_id=target_id,
            source_kind=item.source_kind,
            source_id=item.source_id,
            quote=evidence.get("quote"),
            created_by=actor_sub,
        )
    )


async def delete_sources(db: AsyncSession, candidate_id: str) -> None:
    await db.execute(
        sa_delete(KnowledgeExtractorSource).where(
            KnowledgeExtractorSource.candidate_id == candidate_id
        )
    )


async def fresh_checks(
    db: AsyncSession, run: KnowledgeExtractorRun, candidate: KnowledgeExtractorCandidate
) -> list[dict[str, Any]]:
    mapping = run.mapping_snapshot or {}
    type_ctx = await load_type_context(db, mapping)
    run_candidates = (
        await db.execute(
            select(KnowledgeExtractorCandidate).where(KnowledgeExtractorCandidate.run_id == run.id)
        )
    ).scalars().all()
    await extend_context_from_candidates(db, type_ctx, run_candidates)
    ctx = CheckContext(
        db=db,
        object_types=type_ctx.object_types,
        link_types=type_ctx.link_types,
        actions=type_ctx.actions,
        action_schemas=type_ctx.action_schemas,
        mapping=mapping,
        run_candidates={
            row.id: {"kind": row.kind, "type_id": row.type_id, "status": row.status}
            for row in run_candidates
        },
    )
    return await evaluate_candidate(candidate, ctx)


async def type_write_blocked(
    db: AsyncSession, caller: Caller | None, kind: str, type_id: str
) -> str | None:
    if caller is None:
        return None
    if kind == "object":
        allowed = await resource_allowed(db, caller, RT_OBJECT_TYPE, type_id, PERM_WRITE)
        return None if allowed else f"no write access on object type {type_id}"
    if kind == "link":
        allowed = await resource_allowed(db, caller, RT_LINK_TYPE, type_id, PERM_WRITE)
        return None if allowed else f"no write access on link type {type_id}"
    if kind == "action":
        at = await db.get(OntologyActionType, type_id)
        if at is None:
            return "action type no longer exists"
        allowed = await resource_allowed(db, caller, RT_OBJECT_TYPE, at.object_type_id, PERM_WRITE)
        return None if allowed else f"no write access on object type {at.object_type_id}"
    return None




async def ordered_candidates(
    db: AsyncSession, run_id: str, ids: list[str], order: dict[str, int]
) -> list[KnowledgeExtractorCandidate]:
    rows = (
        await db.execute(
            select(KnowledgeExtractorCandidate).where(KnowledgeExtractorCandidate.id.in_(ids))
        )
    ).scalars().all()
    return sorted(rows, key=lambda r: (order.get(r.kind, 9), r.created_at.isoformat(), r.id))
