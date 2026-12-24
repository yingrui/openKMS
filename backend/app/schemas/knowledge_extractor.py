"""Request/response models for the Knowledge Extractor API."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

SourceKind = Literal["document_channel", "article_channel"]
CandidateKind = Literal["object", "link", "action"]


class ProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=256)
    description: str | None = None
    source_kind: SourceKind
    source_channel_id: str
    model_id: str | None = None
    mapping: dict[str, Any] = Field(default_factory=dict)


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=256)
    description: str | None = None
    source_kind: SourceKind | None = None
    source_channel_id: str | None = None
    model_id: str | None = None
    mapping: dict[str, Any] | None = None


class RunSummaryResponse(BaseModel):
    id: str
    profile_id: str | None
    profile_name: str
    profile_version: int
    model_id: str | None
    model_name: str | None
    status: str
    counts: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None
    error: str | None = None
    created_by: str | None = None
    created_by_name: str | None = None
    created_via: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    applied_at: datetime | None = None
    applied_by: str | None = None
    reverted_at: datetime | None = None
    reverted_by: str | None = None
    created_at: datetime
    updated_at: datetime


class ProfileResponse(BaseModel):
    id: str
    name: str
    description: str | None = None
    source_kind: str
    source_channel_id: str
    model_id: str | None = None
    mapping: dict[str, Any]
    version: int
    created_by: str | None = None
    created_by_name: str | None = None
    created_at: datetime
    updated_at: datetime
    pending_count: int = 0
    issue_count: int = 0
    latest_run: RunSummaryResponse | None = None


class RunCreate(BaseModel):
    mode: Literal["all", "selected"] = "all"
    source_ids: list[str] | None = None


class RunItemResponse(BaseModel):
    id: str
    run_id: str
    source_kind: str
    source_id: str
    title: str | None = None
    content_sha256: str | None = None
    status: str
    error: str | None = None
    counts: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None


class RunResponse(RunSummaryResponse):
    mapping_snapshot: dict[str, Any]
    scope: dict[str, Any]
    items: list[RunItemResponse] = Field(default_factory=list)


class CandidateResponse(BaseModel):
    id: str
    run_id: str
    run_item_id: str | None = None
    kind: str
    type_id: str
    data: dict[str, Any] | None = None
    key_value: str | None = None
    resolved_object_id: str | None = None
    link_source_ref: dict[str, Any] | None = None
    link_target_ref: dict[str, Any] | None = None
    action_target: dict[str, Any] | None = None
    possible_matches: list[dict[str, Any]] | None = None
    before_values: dict[str, Any] | None = None
    evidence: dict[str, Any] | None = None
    checks: list[dict[str, Any]] = Field(default_factory=list)
    source: str
    status: str
    decision: dict[str, Any] | None = None
    history: list[dict[str, Any]] = Field(default_factory=list)
    apply_error: str | None = None
    applied_at: datetime | None = None
    applied_by: str | None = None
    result_object_id: str | None = None
    action_log_id: str | None = None
    reverted_at: datetime | None = None
    reverted_by: str | None = None
    revert_note: str | None = None
    created_at: datetime
    updated_at: datetime


class CandidateListResponse(BaseModel):
    items: list[CandidateResponse]
    total: int


class CandidateRevise(BaseModel):
    data: dict[str, Any] | None = None
    link_source_ref: dict[str, Any] | None = None
    link_target_ref: dict[str, Any] | None = None
    action_target: dict[str, Any] | None = None
    reason: str | None = None


class CandidateDecision(BaseModel):
    action: Literal["accept", "reject"]
    reason: str | None = None
    scope: Literal["this", "rule"] = "this"
    override: bool = False
    override_reason: str | None = None


class CandidateManualCreate(BaseModel):
    kind: CandidateKind
    type_id: str
    run_item_id: str | None = None
    data: dict[str, Any] | None = None
    link_source_ref: dict[str, Any] | None = None
    link_target_ref: dict[str, Any] | None = None
    action_target: dict[str, Any] | None = None
    quote: str | None = None


class ApplyResponse(BaseModel):
    status: str
    applied: list[str] = Field(default_factory=list)
    failed: list[dict[str, Any]] = Field(default_factory=list)
    skipped: list[str] = Field(default_factory=list)


class RevertResponse(BaseModel):
    status: str
    reverted: list[str] = Field(default_factory=list)
    skipped: list[dict[str, Any]] = Field(default_factory=list)
    not_revertible: list[dict[str, Any]] = Field(default_factory=list)


class SourceResponse(BaseModel):
    id: str
    run_id: str
    candidate_id: str
    target_kind: str
    target_type_id: str
    target_id: str
    source_kind: str
    source_id: str
    quote: str | None = None
    created_by: str | None = None
    created_at: datetime
