"""What this agent may read, resolved once and carried with the request.

The bindings live on the workforce agent (`workforce_agent_semantic_models`, `workforce_agent_ontology_groups`). The
qa-agent used to fetch the knowledge base's version of them over HTTP, at a route a later commit deleted — so
`list_ontology_groups` answered 404 and `get_ontology_schema` failed on its normal path.

Sending them with the request fixes two things at once: the tools stop making a round trip per call, and their scope
becomes the agent's actual bindings instead of every model the owner happens to be able to read.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link_type import LinkType
from app.models.ontology_function import OntologyGroup, OntologyGroupObjectType
from app.models.ontology_rule import OntologyRule
from app.models.semantic_model import SemanticModel
from app.models.workforce_agent import (
    WorkforceAgent,
    WorkforceAgentOntologyGroup,
    WorkforceAgentSemanticModel,
)


def empty_scope() -> dict[str, list[dict[str, Any]]]:
    return {"semantic_models": [], "ontology_groups": [], "rules": [], "transitive_links": []}


async def _rules_and_links(
    db: AsyncSession, group_ids: list[str]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """The judgements and the composable relations an agent inherits from its bound groups.

    An agent that does not know `tier` is derived by a rule re-derives it — and two places computing one number
    eventually disagree. It also cannot tell that `供应` may be walked more than one hop, so it stops at the first
    neighbour. Both facts are cheap to send and expensive to leave out.
    """
    if not group_ids:
        return [], []
    type_ids = list(
        (
            await db.execute(
                select(OntologyGroupObjectType.object_type_id).where(
                    OntologyGroupObjectType.group_id.in_(group_ids)
                )
            )
        ).scalars()
    )
    if not type_ids:
        return [], []

    from app.services.ontology_manager.inheritance import descendant_ids

    expanded: set[str] = set(type_ids)
    for type_id in type_ids:
        expanded.update(await descendant_ids(db, type_id))

    rules = (
        await db.execute(
            select(OntologyRule)
            .where(OntologyRule.scope_type_id.in_(expanded))
            .order_by(OntologyRule.name)
        )
    ).scalars()
    from app.services.ontology_rules.condition import describe

    def _outcomes(rule: OntologyRule) -> list[dict[str, str]]:
        """Each outcome as the agent has to read it: the value it writes and the condition that wins it."""
        rows = []
        for outcome in rule.outcomes or []:
            when = outcome.get("when") if isinstance(outcome, dict) else None
            rows.append(
                {
                    "value": str(outcome.get("value") or ""),
                    "defines": " and ".join(describe(when)) if when else "",
                }
            )
        return rows

    rule_rows = [
        {
            "id": rule.id,
            "name": rule.name,
            "description": rule.description,
            "product": rule.product,
            "target_property": rule.target_property,
            "outcomes": _outcomes(rule),
            # A saved condition has no outcomes: the condition itself is what the agent is told.
            "defines": " and ".join(describe(rule.condition)) if rule.condition else "",
        }
        for rule in rules
    ]

    links = (
        await db.execute(
            select(LinkType.name)
            .where(LinkType.is_transitive.is_(True), LinkType.source_object_type_id.in_(expanded))
            .order_by(LinkType.name)
        )
    ).scalars()
    # One name may be declared on a parent and a child; the prompt only needs it once.
    return rule_rows, [{"name": name} for name in dict.fromkeys(links)]


async def data_scope_for_agent(db: AsyncSession, agent: WorkforceAgent | None) -> dict[str, Any]:
    """The models and groups this agent is bound to, with the names a reader (and the model) can use.

    Names travel with the ids so a tool can answer "what may I read" without another request: a tool that has to call
    back for a display name is a tool that breaks when the route changes, which is exactly how this one broke.
    """
    if agent is None:
        return empty_scope()

    models = (
        await db.execute(
            select(SemanticModel.id, SemanticModel.name)
            .join(
                WorkforceAgentSemanticModel,
                WorkforceAgentSemanticModel.semantic_model_id == SemanticModel.id,
            )
            .where(WorkforceAgentSemanticModel.agent_id == agent.id)
        )
    ).all()
    groups = (
        await db.execute(
            select(OntologyGroup.id, OntologyGroup.display_name)
            .join(
                WorkforceAgentOntologyGroup,
                WorkforceAgentOntologyGroup.ontology_group_id == OntologyGroup.id,
            )
            .where(WorkforceAgentOntologyGroup.agent_id == agent.id)
        )
    ).all()

    group_ids = [str(row[0]) for row in groups]
    rules, transitive_links = await _rules_and_links(db, group_ids)
    return {
        "semantic_models": [{"id": str(row[0]), "name": str(row[1] or "")} for row in models],
        "ontology_groups": [{"id": str(row[0]), "name": str(row[1] or "")} for row in groups],
        "rules": rules,
        "transitive_links": transitive_links,
    }
