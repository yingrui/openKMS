"""Extraction runs: creation, source listing, finalisation and responses."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.article import Article
from app.models.document import Document
from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorProfile,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
)
from app.schemas.knowledge_extractor import (
    RunCreate,
    RunItemResponse,
    RunResponse,
    RunSummaryResponse,
)
from app.services.knowledge_extractor.profiles import validate_profile_mapping


class RunError(ValueError):
    pass


async def list_profile_sources(
    db: AsyncSession, source_kind: str, channel_id: str
) -> list[tuple[str, str, str | None]]:
    """`(source_kind, source_id, title)` for every source in the channel."""
    if source_kind == "document_channel":
        rows = (
            await db.execute(
                select(Document.id, Document.name)
                .where(Document.channel_id == channel_id)
                .order_by(Document.created_at.desc())
            )
        ).all()
        return [("document", row[0], row[1]) for row in rows]
    if source_kind == "article_channel":
        rows = (
            await db.execute(
                select(Article.id, Article.name)
                .where(Article.channel_id == channel_id)
                .order_by(Article.created_at.desc())
            )
        ).all()
        return [("article", row[0], row[1]) for row in rows]
    return []


async def create_run(
    db: AsyncSession,
    profile: KnowledgeExtractorProfile,
    body: RunCreate,
    *,
    model_id: str,
    model_name: str | None,
    actor_sub: str | None,
    actor_name: str | None,
    actor_via: str | None,
) -> tuple[KnowledgeExtractorRun, list[str]]:
    await validate_profile_mapping(db, profile.mapping or {})
    sources = await list_profile_sources(db, profile.source_kind, profile.source_channel_id)
    if body.mode == "selected":
        wanted = set(body.source_ids or [])
        if not wanted:
            raise RunError("select at least one source, or run on the whole channel")
        sources = [s for s in sources if s[1] in wanted]
        missing = wanted - {s[1] for s in sources}
        if missing:
            raise RunError(f"some selected sources are not in the channel: {', '.join(sorted(missing))}")
    if not sources:
        raise RunError("the source channel has no documents or articles yet")

    run = KnowledgeExtractorRun(
        id=uuid.uuid4().hex,
        profile_id=profile.id,
        profile_name=profile.name,
        profile_version=profile.version,
        mapping_snapshot=profile.mapping or {},
        model_id=model_id,
        model_name=model_name,
        status="queued",
        scope={"mode": body.mode, "source_ids": [s[1] for s in sources]},
        counts={"items": len(sources), "objects": 0, "links": 0, "actions": 0, "issues": 0},
        usage={"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "calls": 0},
        created_by=actor_sub,
        created_by_name=actor_name,
        created_via=actor_via,
    )
    db.add(run)
    await db.flush()
    item_ids: list[str] = []
    for source_kind, source_id, title in sources:
        item = KnowledgeExtractorRunItem(
            id=uuid.uuid4().hex,
            run_id=run.id,
            source_kind=source_kind,
            source_id=source_id,
            title=title,
            status="pending",
        )
        db.add(item)
        item_ids.append(item.id)
    await db.flush()
    return run, item_ids


def run_summary(run: KnowledgeExtractorRun) -> RunSummaryResponse:
    return RunSummaryResponse(
        id=run.id,
        profile_id=run.profile_id,
        profile_name=run.profile_name,
        profile_version=run.profile_version,
        model_id=run.model_id,
        model_name=run.model_name,
        status=run.status,
        counts=run.counts,
        usage=run.usage,
        error=run.error,
        created_by=run.created_by,
        created_by_name=run.created_by_name,
        created_via=run.created_via,
        started_at=run.started_at,
        finished_at=run.finished_at,
        applied_at=run.applied_at,
        applied_by=run.applied_by,
        reverted_at=run.reverted_at,
        reverted_by=run.reverted_by,
        created_at=run.created_at,
        updated_at=run.updated_at,
    )


async def run_response(db: AsyncSession, run: KnowledgeExtractorRun) -> RunResponse:
    items = (
        await db.execute(
            select(KnowledgeExtractorRunItem)
            .where(KnowledgeExtractorRunItem.run_id == run.id)
            .order_by(KnowledgeExtractorRunItem.source_id)
        )
    ).scalars().all()
    return RunResponse(
        **run_summary(run).model_dump(),
        mapping_snapshot=run.mapping_snapshot or {},
        scope=run.scope or {},
        items=[
            RunItemResponse(
                id=item.id,
                run_id=item.run_id,
                source_kind=item.source_kind,
                source_id=item.source_id,
                title=item.title,
                content_sha256=item.content_sha256,
                status=item.status,
                error=item.error,
                counts=item.counts,
                usage=item.usage,
                started_at=item.started_at,
                finished_at=item.finished_at,
            )
            for item in items
        ],
    )


async def finalize_run(db: AsyncSession, run_id: str) -> KnowledgeExtractorRun | None:
    """Recompute run state/counts from its items and candidates. Safe to call after each item."""
    run = await db.get(KnowledgeExtractorRun, run_id)
    if not run:
        return None
    items = (
        await db.execute(
            select(KnowledgeExtractorRunItem).where(KnowledgeExtractorRunItem.run_id == run_id)
        )
    ).scalars().all()
    if any(item.status in ("pending", "running") for item in items):
        if run.status == "queued":
            run.status = "running"
        return run
    usage = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "calls": 0}
    counts = {"items": len(items), "objects": 0, "links": 0, "actions": 0, "issues": 0}
    for item in items:
        item_usage = item.usage or {}
        for k in ("input_tokens", "output_tokens", "total_tokens", "calls"):
            usage[k] = usage.get(k, 0) + int(item_usage.get(k) or 0)
        item_counts = item.counts or {}
        for k in ("objects", "links", "actions", "issues"):
            counts[k] += int(item_counts.get(k) or 0)
    run.usage = usage
    run.counts = counts
    if run.status in ("queued", "running"):
        total_candidates = counts["objects"] + counts["links"] + counts["actions"]
        run.status = "ready" if total_candidates > 0 else "failed"
        if run.status == "failed" and not run.error:
            run.error = "no candidates were produced (check the model configuration and source text)"
        run.finished_at = datetime.now(timezone.utc)
    await db.flush()
    return run


async def candidate_counts(db: AsyncSession, run_id: str) -> dict[str, int]:
    rows = (
        await db.execute(
            select(KnowledgeExtractorCandidate.kind).where(KnowledgeExtractorCandidate.run_id == run_id)
        )
    ).scalars().all()
    out: dict[str, Any] = {"object": 0, "link": 0, "action": 0}
    for kind in rows:
        out[kind] = out.get(kind, 0) + 1
    return out
