"""Extraction profile CRUD, validation and summary counts."""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorProfile,
    KnowledgeExtractorRun,
)
from app.schemas.knowledge_extractor import (
    ProfileCreate,
    ProfileResponse,
    ProfileUpdate,
    RunSummaryResponse,
)
from app.services.knowledge_extractor.extraction import load_type_context
from app.services.knowledge_extractor.mapping import validate_mapping


class MappingValidationError(ValueError):
    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


async def validate_profile_mapping(db: AsyncSession, mapping: object) -> None:
    ctx = await load_type_context(db, mapping if isinstance(mapping, dict) else {})
    errors = validate_mapping(
        mapping,
        object_types=ctx.object_types,
        link_types=ctx.link_types,
        actions=ctx.actions,
        action_schemas=ctx.action_schemas,
    )
    if errors:
        raise MappingValidationError(errors)


def _run_summary(run: KnowledgeExtractorRun | None) -> RunSummaryResponse | None:
    if run is None:
        return None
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


async def _latest_run(db: AsyncSession, profile_id: str) -> KnowledgeExtractorRun | None:
    return (
        await db.execute(
            select(KnowledgeExtractorRun)
            .where(KnowledgeExtractorRun.profile_id == profile_id)
            .order_by(KnowledgeExtractorRun.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def profile_response(db: AsyncSession, profile: KnowledgeExtractorProfile) -> ProfileResponse:
    latest = await _latest_run(db, profile.id)
    pending = 0
    issues = 0
    if latest:
        rows = (
            await db.execute(
                select(KnowledgeExtractorCandidate.status, KnowledgeExtractorCandidate.checks).where(
                    KnowledgeExtractorCandidate.run_id == latest.id
                )
            )
        ).all()
        pending = sum(1 for status, _ in rows if status == "pending")
        issues = sum(
            1
            for _, checks in rows
            if any(not c.get("ok") for c in (checks or []))
        )
    return ProfileResponse(
        id=profile.id,
        name=profile.name,
        description=profile.description,
        source_kind=profile.source_kind,
        source_channel_id=profile.source_channel_id,
        model_id=profile.model_id,
        mapping=profile.mapping or {},
        version=profile.version,
        created_by=profile.created_by,
        created_by_name=profile.created_by_name,
        created_at=profile.created_at,
        updated_at=profile.updated_at,
        pending_count=pending,
        issue_count=issues,
        latest_run=_run_summary(latest),
    )


async def create_profile(
    db: AsyncSession, body: ProfileCreate, *, actor_sub: str | None, actor_name: str | None
) -> KnowledgeExtractorProfile:
    await validate_profile_mapping(db, body.mapping)
    profile = KnowledgeExtractorProfile(
        id=__import__("uuid").uuid4().hex,
        name=body.name.strip(),
        description=body.description,
        source_kind=body.source_kind,
        source_channel_id=body.source_channel_id,
        model_id=body.model_id,
        mapping=body.mapping or {},
        version=1,
        created_by=actor_sub,
        created_by_name=actor_name,
    )
    db.add(profile)
    await db.flush()
    return profile


async def update_profile(
    db: AsyncSession, profile: KnowledgeExtractorProfile, body: ProfileUpdate
) -> KnowledgeExtractorProfile:
    data = body.model_dump(exclude_unset=True)
    mapping = data.get("mapping")
    if mapping is not None:
        await validate_profile_mapping(db, mapping)
    changed = False
    for field_name in ("name", "description", "source_kind", "source_channel_id", "mapping"):
        if field_name in data and data[field_name] is not None:
            if field_name == "name":
                setattr(profile, field_name, str(data[field_name]).strip())
            else:
                setattr(profile, field_name, data[field_name])
            changed = True
    if "model_id" in data:
        profile.model_id = data["model_id"]
        changed = True
    if changed:
        profile.version = (profile.version or 1) + 1
    await db.flush()
    return profile


def profile_mapping_summary(mapping: dict[str, Any]) -> dict[str, int]:
    return {
        "objects": len(mapping.get("objects") or []),
        "links": len(mapping.get("links") or []),
        "actions": len(mapping.get("actions") or []),
    }
