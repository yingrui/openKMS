"""Shared helpers for the Knowledge Extractor routes."""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.article_channel import ArticleChannel
from app.models.document_channel import DocumentChannel
from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorProfile,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
)
from app.schemas.knowledge_extractor import CandidateResponse
from app.services.identity.acl.caller import Caller
from app.services.identity.acl.resource_acl_constants import (
    PERM_READ,
    RT_ARTICLE_CHANNEL,
    RT_DOCUMENT_CHANNEL,
)
from app.services.identity.acl.resource_guard import resource_allowed
from app.services.identity.actor import display_name, subject
from app.services.knowledge_extractor.sources import readable_sources


def actor_info(request: Request) -> dict[str, Any]:
    payload = getattr(request.state, "openkms_jwt_payload", None) or {}
    via = "cli" if payload.get("openkms_auth_via") == "api_key" else "ui"
    return {
        "sub": subject(payload),
        "name": display_name(payload),
        "via": via,
        "api_key_id": payload.get("openkms_api_key_id"),
    }


async def get_channel(
    db: AsyncSession, source_kind: str, channel_id: str
) -> DocumentChannel | ArticleChannel | None:
    if source_kind == "document_channel":
        return await db.get(DocumentChannel, channel_id)
    if source_kind == "article_channel":
        return await db.get(ArticleChannel, channel_id)
    return None


async def ensure_channel_readable(
    db: AsyncSession, caller: Caller, source_kind: str, channel_id: str
) -> Any:
    channel = await get_channel(db, source_kind, channel_id)
    if not channel:
        raise HTTPException(status_code=404, detail="source channel not found")
    rt = RT_DOCUMENT_CHANNEL if source_kind == "document_channel" else RT_ARTICLE_CHANNEL
    if not await resource_allowed(db, caller, rt, channel_id, PERM_READ):
        raise HTTPException(status_code=403, detail="you cannot read this channel")
    return channel


async def load_profile(db: AsyncSession, profile_id: str) -> KnowledgeExtractorProfile:
    profile = await db.get(KnowledgeExtractorProfile, profile_id)
    if not profile:
        raise HTTPException(status_code=404, detail="extraction profile not found")
    return profile


async def load_run(db: AsyncSession, run_id: str) -> KnowledgeExtractorRun:
    run = await db.get(KnowledgeExtractorRun, run_id)
    if not run:
        raise HTTPException(status_code=404, detail="extraction run not found")
    return run


async def readable_run_item_ids(
    db: AsyncSession, caller: Caller, run_id: str
) -> tuple[set[str], dict[str, KnowledgeExtractorRunItem]]:
    items = (
        await db.execute(
            select(KnowledgeExtractorRunItem).where(KnowledgeExtractorRunItem.run_id == run_id)
        )
    ).scalars().all()
    refs = [(item.source_kind, item.source_id) for item in items]
    allowed = await readable_sources(db, caller, refs)
    by_id = {item.id: item for item in items}
    readable_ids = {
        item.id for item in items if (item.source_kind, item.source_id) in allowed
    }
    return readable_ids, by_id


def candidate_visible(
    cand: KnowledgeExtractorCandidate,
    readable_ids: set[str],
) -> bool:
    if cand.run_item_id is None:
        return True
    return cand.run_item_id in readable_ids


def candidate_response(row: KnowledgeExtractorCandidate) -> CandidateResponse:
    return CandidateResponse.model_validate(row, from_attributes=True)
