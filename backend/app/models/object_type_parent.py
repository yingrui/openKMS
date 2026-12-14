"""A type may be a kind of another type — the one axiom the ontology layer was missing.

`subClassOf`, in OWL terms. It is a row rather than a paragraph in a document because five readers need
it: the object list (choosing a type means choosing everything under it), a rule's scope, permissions,
the type tree, and the prompt an agent is briefed with. Each of those would otherwise re-implement
"and its children" and drift.

Two decisions are enforced here rather than by discipline:

* the edge cannot point at itself (`CHECK`), and
* a parent cannot be deleted while a child still names it (`RESTRICT`). Cascade would make a type
  silently lose half of its definition; the API turns the refusal into a 409 that says which children.

Cycles are refused by the service, not by SQL, because the check is a graph walk — see
`services/ontology_manager/inheritance.py`.
"""

from __future__ import annotations

from sqlalchemy import CheckConstraint, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class ObjectTypeParent(Base):
    """`type_id` is a kind of `parent_id`."""

    __tablename__ = "object_type_parents"

    type_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="CASCADE"), primary_key=True
    )
    #: RESTRICT: a parent still in use cannot be deleted. Losing the link quietly is worse than a 409.
    parent_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="RESTRICT"), primary_key=True, index=True
    )

    __table_args__ = (
        CheckConstraint("type_id <> parent_id", name="ck_object_type_parents_not_self"),
        Index("ix_object_type_parents_type_id", "type_id"),
    )
