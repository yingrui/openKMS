"""domain context object type membership

Revision ID: s0t1u2v3w4x5
Revises: r9s0t1u2v3w4
Create Date: 2026-12-04
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s0t1u2v3w4x5"
down_revision: Union[str, Sequence[str], None] = "r9s0t1u2v3w4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Seed memberships from the contexts created against the live ontology graph.
_CONTEXT_OBJECT_TYPES: dict[str, tuple[str, ...]] = {
    "channelMargin": (
        "MarginMarket",
        "MarginPricePolicy",
        "MarginProduct",
        "MarginDistributor",
    ),
    "capacityAllocation": (
        "Product",
        "Distributor",
        "Cycle",
        "ProductionPlan",
        "WeeklyForecast",
        "AllocationLine",
        "AllocationScenario",
        "DistributorDemand",
        "CycleDecision",
        "ForecastAdjustment",
        "WosStandard",
    ),
    "portfolioBacktest": (
        "Portfolio",
        "Holding",
        "Transaction",
        "Simulation",
        "Stock",
    ),
    "marketFactors": (
        "Factor",
        "AlphaFactor",
        "FactorCategory",
        "CauseEvent",
        "CauseCategory",
        "EffectObservation",
    ),
    "insurance": ("InsuranceProduct", "Disease"),
}


def upgrade() -> None:
    op.create_table(
        "domain_context_object_types",
        sa.Column("context_id", sa.String(length=64), nullable=False),
        sa.Column("object_type_id", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(["context_id"], ["domain_contexts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["object_type_id"], ["object_types.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("context_id", "object_type_id"),
    )
    bind = op.get_bind()
    for api_name, type_names in _CONTEXT_OBJECT_TYPES.items():
        context_id = bind.execute(
            sa.text("SELECT id FROM domain_contexts WHERE api_name = :api_name"),
            {"api_name": api_name},
        ).scalar()
        if not context_id:
            continue
        for type_name in type_names:
            object_type_id = bind.execute(
                sa.text("SELECT id FROM object_types WHERE name = :name"),
                {"name": type_name},
            ).scalar()
            if not object_type_id:
                continue
            bind.execute(
                sa.text(
                    "INSERT INTO domain_context_object_types (context_id, object_type_id) "
                    "VALUES (:context_id, :object_type_id) "
                    "ON CONFLICT DO NOTHING"
                ),
                {"context_id": context_id, "object_type_id": object_type_id},
            )


def downgrade() -> None:
    op.drop_table("domain_context_object_types")
