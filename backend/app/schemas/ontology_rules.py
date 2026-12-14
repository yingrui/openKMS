"""HTTP shapes for ontology rules.

Deliberately thin: the condition is stored and returned as the JSON the compiler accepts, so the API
does not invent a second, drift-prone representation of it. Validation of the *shape* happens in the
service (`rules/condition.py`), which is also what the evaluator runs — one contract, not two.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator

from app.models.ontology_rule import RULE_PRODUCTS, RULE_STATUSES


class RuleOutcome(BaseModel):
    """One outcome: when `when` holds, the property gets `value`. Outcomes are ordered; the first match wins."""

    when: dict[str, Any]
    value: str = Field(min_length=1, max_length=256)


class OntologyRuleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=256)
    description: str = ""
    scope_type_id: str
    #: A `filter` rule's condition. A `derive_property` rule carries `outcomes` instead.
    condition: dict[str, Any] | None = None
    product: str = "derive_property"
    target_property: str | None = None
    outcomes: list[RuleOutcome] | None = None
    owner: str | None = None
    effective_from: datetime | None = None

    @field_validator("product")
    @classmethod
    def _known_product(cls, value: str) -> str:
        if value not in RULE_PRODUCTS:
            raise ValueError(f"product must be one of {list(RULE_PRODUCTS)}")
        return value


class OntologyRuleUpdate(BaseModel):
    """Every field optional: a PATCH edits the rule and bumps its version.

    `condition` and `target_property` may be sent together with `product`; the evaluator re-reads all
    of them, so a half-applied edit is not a state it can see.
    """

    name: str | None = Field(default=None, min_length=1, max_length=256)
    description: str | None = None
    condition: dict[str, Any] | None = None
    product: str | None = None
    target_property: str | None = None
    outcomes: list[RuleOutcome] | None = None
    owner: str | None = None
    effective_from: datetime | None = None
    status: str | None = None

    @field_validator("product")
    @classmethod
    def _known_product(cls, value: str | None) -> str | None:
        if value is not None and value not in RULE_PRODUCTS:
            raise ValueError(f"product must be one of {list(RULE_PRODUCTS)}")
        return value

    @field_validator("status")
    @classmethod
    def _known_status(cls, value: str | None) -> str | None:
        if value is not None and value not in RULE_STATUSES:
            raise ValueError(f"status must be one of {list(RULE_STATUSES)}")
        return value


class OntologyRuleResponse(BaseModel):
    id: str
    name: str
    description: str
    scope_type_id: str
    scope_type_name: str | None = None
    condition: dict[str, Any] | None
    product: str
    target_property: str | None
    outcomes: list[RuleOutcome] | None
    owner: str | None
    version: int
    status: str
    effective_from: datetime | None
    last_run_at: datetime | None
    hit_count: int | None
    created_at: datetime
    updated_at: datetime


class OntologyRuleListResponse(BaseModel):
    items: list[OntologyRuleResponse]
    total: int


class RuleHit(BaseModel):
    """One matched instance, and what it was matched on."""

    object_id: str
    label: str
    #: The far-end ids that produced the match — the reader's evidence, capped at a sane length.
    from_ids: list[str] = []


class PreviewChange(BaseModel):
    """What a new condition would do, without doing it."""

    entering: list[str]
    leaving: list[str]
    #: Counts are here so a caller can show "1,990 of 6,200" without re-counting server-side.
    matched_now: int
    matched_after: int


class EvaluateReport(BaseModel):
    matched: int
    written: int
    cleared: int
    hits: list[RuleHit] = []
    #: True when the rule's `effective_from` is in the future: declared, deliberately not applied.
    skipped: bool = False
