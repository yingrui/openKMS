"""Source provenance queries and the read filter that keeps evidence behind channel ACLs."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.article import Article
from app.models.document import Document
from app.models.knowledge_extractor import KnowledgeExtractorSource
from app.services.identity.acl.caller import Caller
from app.services.identity.acl.resource_acl_constants import (
    PERM_READ,
    RT_ARTICLE_CHANNEL,
    RT_DOCUMENT_CHANNEL,
)
from app.services.identity.acl.resource_guard import resource_allowed


async def readable_sources(
    db: AsyncSession,
    caller: Caller,
    refs: list[tuple[str, str]],
) -> set[tuple[str, str]]:
    """Subset of `(source_kind, source_id)` pairs whose channel the caller may read.

    Reading a candidate's evidence is reading the document, so it follows the channel ACL. A missing source is
    treated as unreadable (its content cannot be shown either way).
    """
    if not refs:
        return set()
    doc_ids = {sid for kind, sid in refs if kind == "document"}
    art_ids = {sid for kind, sid in refs if kind == "article"}
    channels: dict[tuple[str, str], str] = {}
    if doc_ids:
        for row in (
            await db.execute(select(Document.id, Document.channel_id).where(Document.id.in_(doc_ids)))
        ).all():
            channels[("document", row[0])] = row[1]
    if art_ids:
        for row in (
            await db.execute(select(Article.id, Article.channel_id).where(Article.id.in_(art_ids)))
        ).all():
            channels[("article", row[0])] = row[1]
    checked: dict[tuple[str, str], bool] = {}
    allowed: set[tuple[str, str]] = set()
    for ref in set(refs):
        channel_id = channels.get(ref)
        if not channel_id:
            continue
        cache_key = (ref[0], channel_id)
        if cache_key not in checked:
            rt = RT_DOCUMENT_CHANNEL if ref[0] == "document" else RT_ARTICLE_CHANNEL
            checked[cache_key] = await resource_allowed(db, caller, rt, channel_id, PERM_READ)
        if checked[cache_key]:
            allowed.add(ref)
    return allowed


async def list_sources(
    db: AsyncSession,
    *,
    target_kind: str,
    target_type_id: str,
    target_id: str,
    allowed: set[tuple[str, str]] | None = None,
) -> list[KnowledgeExtractorSource]:
    rows = (
        await db.execute(
            select(KnowledgeExtractorSource)
            .where(
                KnowledgeExtractorSource.target_kind == target_kind,
                KnowledgeExtractorSource.target_type_id == target_type_id,
                KnowledgeExtractorSource.target_id == target_id,
            )
            .order_by(KnowledgeExtractorSource.created_at)
        )
    ).scalars().all()
    if allowed is None:
        return list(rows)
    return [r for r in rows if (r.source_kind, r.source_id) in allowed]


def redact_evidence(candidate: Any, readable: bool) -> Any:
    """Hide the quote and offsets when the caller cannot read the source document."""
    if readable:
        return candidate
    candidate.evidence = None
    return candidate
