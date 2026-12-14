"""Ontology rule: a business judgement over a type, with an owner and a version.

`condition` is the structured shape `services/ontology_rules/condition.py` compiles; the row stores
what a person wrote, not a query. `target_property` is the property a `derive_property` rule writes —
one property per rule, unique per type, so two rules can never silently fight over the same value
(enforced by a unique index, not by good intentions).

`status` has two values on purpose: this is a single-author surface today, and a `draft` state nobody
uses would be a switch that lies. When a second author or an approval flow appears, the state machine
grows then.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

#: What a rule produces. `filter` names a condition for object sets; the others write or report.
RULE_PRODUCTS = ("derive_property", "filter", "violation", "flag")
#: A rule is either in effect or it is not. No `draft` until a second author exists.
RULE_STATUSES = ("active", "retired")


class OntologyRule(Base):
    """One business judgement, declared over one object type."""

    __tablename__ = "ontology_rules"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    #: The short label a list row can hold.
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    #: One sentence, in business words — what the rule decides, not how it is written.
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")

    #: The type the rule applies to. Permissions follow it, the way a metric rule follows its metric.
    scope_type_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="CASCADE"), nullable=False, index=True
    )
    #: A `filter` rule's condition; see `services/ontology_rules/condition.py` for the allowed shapes.
    condition: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    product: Mapped[str] = mapped_column(String(32), nullable=False, default="derive_property")
    #: A `derive_property` rule's outcomes: `[{when: <condition>, value: str}]`, first match wins. One outcome is
    #: the degenerate case (a flag); several are a classification. `condition` and `outcomes` are never both set —
    #: each product has one carrier, so there is nothing to keep in step.
    outcomes: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    #: For `derive_property`: the instance property the value lands on.
    target_property: Mapped[str | None] = mapped_column(String(128), nullable=True)

    owner: Mapped[str | None] = mapped_column(String(256), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    #: A future timestamp means "declared, not in effect yet" — evaluation skips it rather than guessing.
    effective_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: How many instances the last evaluation matched. A zero here is the signal that a rule went stale.
    hit_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        # Two rules writing one property is a silent overwrite race. Postgres treats NULLs as distinct,
        # so `filter` / `violation` rules (no target property) never collide with each other.
        Index("uq_ontology_rules_target_property", "scope_type_id", "target_property", unique=True),
    )
