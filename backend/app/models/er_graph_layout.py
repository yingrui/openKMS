"""Where a reader put the boxes of an ER diagram — one arrangement per scope, shared by everyone.

The picture is the same for every reader (the joins are), so its arrangement is too: a dragged box is
a statement about the diagram, not about the person who dragged it. One row per scope; the scope is a
plain string the frontend picks — `catalog`, `dataset:<id>`, `model:<id>` — because each of those is a
different picture of overlapping tables.

Only boxes somebody moved are stored in `positions`: an untouched box should keep following the layout
the joins imply, so a narrower window re-flows it instead of pinning it to a wide screen's coordinates.
"""

from __future__ import annotations

from datetime import datetime
from uuid import uuid4

from sqlalchemy import DateTime, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _uuid() -> str:
    return str(uuid4())


class ErGraphLayout(Base):
    __tablename__ = "er_graph_layouts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    #: `catalog`, `dataset:<id>` or `model:<id>` — one row per picture.
    scope: Mapped[str] = mapped_column(String(128), nullable=False, unique=True, index=True)
    #: `{ "<dataset id>": {"x": number, "y": number} }` — moved boxes only.
    positions: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    #: Dataset ids whose boxes are folded shut.
    collapsed: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    updated_by: Mapped[str | None] = mapped_column(String(512), nullable=True)
    updated_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
