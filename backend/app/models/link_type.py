"""LinkType model for ontology relationship schema definitions."""
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base

# Cardinality: one-to-one (indicator, not enforced), one-to-many, many-to-one, many-to-many
CARDINALITY_CHOICES = ("one-to-one", "one-to-many", "many-to-one", "many-to-many")


class LinkType(Base):
    """Schema definition for a relationship between two object types."""

    __tablename__ = "link_types"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    # The name code and Cypher use for this link type (`client("governed_by")`). Fixed at
    # creation; `name` is the label people see. NULL only on rows predating the column.
    api_name: Mapped[str | None] = mapped_column(
        String(128), nullable=True, unique=True, index=True
    )
    # Graph identity: assigned at creation, never rewritten (see object_neo4j_store.link_rel_type).
    neo4j_rel_type: Mapped[str | None] = mapped_column(String(256), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_object_type_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_object_type_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("object_types.id", ondelete="CASCADE"), nullable=False, index=True
    )
    cardinality: Mapped[str] = mapped_column(
        String(32), nullable=False, default="one-to-many"
    )  # one-to-one | one-to-many | many-to-one | many-to-many
    # A relation that carries through a chain: `A supplies B supplies C` means `A supplies C`. Declared, not
    # inferred from the data — it is a statement about the business, and it is what lets a reader (or an agent)
    # walk more than one hop instead of stopping at the first neighbour.
    is_transitive: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    dataset_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("datasets.id", ondelete="SET NULL"), nullable=True, index=True
    )  # When many-to-many: links to the junction table dataset
    source_key_property: Mapped[str | None] = mapped_column(String(128), nullable=True)  # Property in source object type for FK
    target_key_property: Mapped[str | None] = mapped_column(String(128), nullable=True)  # Property in target object type for FK
    source_dataset_column: Mapped[str | None] = mapped_column(String(128), nullable=True)  # Column in junction table for source FK
    target_dataset_column: Mapped[str | None] = mapped_column(String(128), nullable=True)  # Column in junction table for target FK
    created_by: Mapped[str | None] = mapped_column(String(512), nullable=True, index=True)
    created_by_name: Mapped[str | None] = mapped_column(String(256), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
