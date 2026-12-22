"""Saved Search Arounds: a chain of relations and filters, reusable from objects of its start type.

Vertex's "Saved Search Around" — the panel's steps saved as a resource, so the same walk runs again from another
object of the same type and appears in the panel's picker for those objects.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _id() -> str:
    return uuid.uuid4().hex


class SearchAround(Base):
    """A named chain of steps: `object_type_id` is the type the walk starts from."""

    __tablename__ = "search_arounds"
    __table_args__ = (Index("ix_search_arounds_object_type_id", "object_type_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_id)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    object_type_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="CASCADE"), nullable=False
    )
    #: `[{link_type_id, direction, filters}]` — the chain as the panel defined it.
    steps: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    owner_sub: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    owner_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
