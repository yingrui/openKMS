"""Knowledge Extractor: extraction profiles, runs, candidates and sources.

Everything here lives beside the ontology, never in it: a run only produces candidates; the ontology is written
when an accepted candidate is applied, through the existing object/link write services or an Action.
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class KnowledgeExtractorProfile(Base):
    """One declaration: source channel + object/link/action mapping. Saving bumps `version`."""

    __tablename__ = "knowledge_extractor_profiles"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    source_channel_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    model_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("api_models.id", ondelete="SET NULL"), nullable=True
    )
    mapping: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class KnowledgeExtractorRun(Base):
    """One extraction run: a snapshot of a profile version + model over a set of sources."""

    __tablename__ = "knowledge_extractor_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    profile_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("knowledge_extractor_profiles.id", ondelete="SET NULL"), nullable=True, index=True
    )
    profile_name: Mapped[str] = mapped_column(String(256), nullable=False)
    profile_version: Mapped[int] = mapped_column(Integer, nullable=False)
    mapping_snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    model_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    model_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, index=True)
    scope: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    counts: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    usage: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_via: Mapped[str | None] = mapped_column(String(8), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    applied_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    reverted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reverted_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class KnowledgeExtractorRunItem(Base):
    """One source (document or article) in a run."""

    __tablename__ = "knowledge_extractor_run_items"
    __table_args__ = (UniqueConstraint("run_id", "source_id", name="uq_ke_run_items_run_source"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    run_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("knowledge_extractor_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    content_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    counts: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    usage: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class KnowledgeExtractorCandidate(Base):
    """A proposed object, link or action — reviewed before it touches the ontology."""

    __tablename__ = "knowledge_extractor_candidates"
    __table_args__ = (
        Index("ix_ke_candidates_run_status", "run_id", "status"),
        Index("ix_ke_candidates_run_kind", "run_id", "kind"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    run_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("knowledge_extractor_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    run_item_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey("knowledge_extractor_run_items.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    type_id: Mapped[str] = mapped_column(String(64), nullable=False)
    data: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    key_value: Mapped[str | None] = mapped_column(String(256), nullable=True)
    resolved_object_id: Mapped[str | None] = mapped_column(String(256), nullable=True)
    link_source_ref: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    link_target_ref: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    action_target: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    possible_matches: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    before_values: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    evidence: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    checks: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    source: Mapped[str] = mapped_column(String(8), nullable=False, default="model", server_default="model")
    status: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    decision: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    history: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    apply_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    applied_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    result_object_id: Mapped[str | None] = mapped_column(String(256), nullable=True)
    action_log_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reverted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reverted_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    revert_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class KnowledgeExtractorSource(Base):
    """Provenance sidecar: which document/article a created object or link came from."""

    __tablename__ = "knowledge_extractor_sources"
    __table_args__ = (
        Index("ix_ke_sources_target", "target_kind", "target_type_id", "target_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    run_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("knowledge_extractor_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    candidate_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("knowledge_extractor_candidates.id", ondelete="CASCADE"), nullable=False
    )
    target_kind: Mapped[str] = mapped_column(String(8), nullable=False)
    target_type_id: Mapped[str] = mapped_column(String(64), nullable=False)
    target_id: Mapped[str] = mapped_column(String(256), nullable=False)
    source_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    quote: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
