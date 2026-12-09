"""A lightweight bounded context used to organize Domain Services."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class DomainContext(Base):
    __tablename__ = "domain_contexts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    api_name: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class DomainContextObject(Base):
    """A carefully chosen domain object in a bounded context's ubiquitous language.

    Aggregate-level nouns only — not Object Types, value objects, or DTOs. No link to the
    ontology: realization as an Object Type is a later concern with its own readers.

    ``is_root`` marks the optional aggregate-entry role (not a separate Aggregate type).
    """

    __tablename__ = "domain_context_objects"
    __table_args__ = (
        UniqueConstraint(
            "context_id",
            "name",
            name="uq_domain_context_objects_context_name",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    context_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("domain_contexts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_root: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class DomainContextObjectAssociation(Base):
    """An association between two domain objects in the same bounded context.

    Aggregate-level model edges (the interior of the domain model). Distinct from strategic
    Context Map relations between contexts. Runtime resolve/call does not read these.
    """

    __tablename__ = "domain_context_object_associations"
    __table_args__ = (
        UniqueConstraint(
            "context_id",
            "from_object_id",
            "to_object_id",
            "name",
            name="uq_domain_context_object_associations_pair_name",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    context_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("domain_contexts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    from_object_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("domain_context_objects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    to_object_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("domain_context_objects.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


# Strategic Context Map edges only — runtime resolve/call does not read these.
RELATION_KINDS = (
    "partnership",
    "shared_kernel",
    "upstream_downstream",
    "customer_supplier",
)
SYMMETRIC_RELATION_KINDS = frozenset({"partnership", "shared_kernel"})


class DomainContextRelation(Base):
    """A strategic relationship between two bounded contexts (Context Map edge)."""

    __tablename__ = "domain_context_relations"
    __table_args__ = (
        UniqueConstraint(
            "kind",
            "from_context_id",
            "to_context_id",
            name="uq_domain_context_relations_kind_pair",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    #: Asymmetric: upstream. Symmetric: lexicographically smaller id (normalized on write).
    from_context_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("domain_contexts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    #: Asymmetric: downstream. Symmetric: lexicographically larger id.
    to_context_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("domain_contexts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
