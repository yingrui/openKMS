"""Model calls and prompt builders for Knowledge Extractor (pydantic-ai structured output)."""

from __future__ import annotations

import json
from typing import Any

from openai import AsyncOpenAI
from pydantic_ai import Agent, PromptedOutput, StructuredDict
from pydantic_ai.exceptions import ModelAPIError, UnexpectedModelBehavior, UserError
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.profiles.openai import OpenAIModelProfile
from pydantic_ai.providers.openai import OpenAIProvider
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.api_model import ApiModel
from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType
from app.services.knowledge_extractor.mapping import (
    action_kind_key,
    actions_for_type,
    link_kind_key,
    links_for_type,
    object_key_properties,
)

_LLM_EXTRACTION_PROFILE = OpenAIModelProfile(
    supports_json_schema_output=False,
    supports_json_object_output=True,
)


async def load_chat_model(db: AsyncSession, model_id: str) -> ApiModel:
    stmt = (
        select(ApiModel)
        .options(selectinload(ApiModel.provider_rel))
        .where(ApiModel.id == model_id)
    )
    model = (await db.execute(stmt)).scalar_one_or_none()
    if not model:
        raise ValueError(f"model {model_id} does not exist")
    if not model.provider_rel:
        raise ValueError(f"model {model_id} has no provider")
    return model


async def call_extraction_model(
    model: ApiModel, output_schema: dict[str, Any], system_prompt: str, user_prompt: str
) -> tuple[dict[str, Any], dict[str, Any]]:
    """One structured-output call. Returns (output, usage)."""
    base_url = (model.provider_rel.base_url or "").rstrip("/")
    if base_url and not base_url.endswith("/v1"):
        base_url = f"{base_url}/v1"
    client = AsyncOpenAI(base_url=base_url, api_key=model.provider_rel.api_key or "dummy")
    provider = OpenAIProvider(openai_client=client)
    chat_model = OpenAIChatModel(
        model.model_name or "gpt-4",
        provider=provider,
        profile=_LLM_EXTRACTION_PROFILE,
    )
    structured = StructuredDict(
        output_schema,
        name="KnowledgeExtraction",
        description="Extracted object, link and action candidates",
    )
    agent = Agent(
        chat_model,
        output_type=PromptedOutput(structured),
        system_prompt=system_prompt,
    )
    try:
        result = await agent.run(user_prompt)
    except (ModelAPIError, UnexpectedModelBehavior, UserError) as e:
        raise ValueError(f"model call failed: {str(e)[:300]}") from e
    except Exception as e:  # network / provider errors
        raise ValueError(f"model call failed: {str(e)[:300]}") from e
    usage = result.usage()
    return dict(result.output or {}), {
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "total_tokens": usage.total_tokens,
        "calls": 1,
    }


def build_system_prompt() -> str:
    return (
        "You extract structured knowledge from one part of a document. Return the JSON object requested by "
        "the output schema only.\n"
        "Rules:\n"
        "- Only use the properties, link types and action types declared in the schema; never invent types or fields.\n"
        "- Every candidate MUST include `quote`: a verbatim substring copied from the document (<= 200 characters). "
        "Never paraphrase or translate the quote.\n"
        "- Never output an object id. For an existing object use the *_lookup object with a name or key property values.\n"
        "- Omit fields that the document does not state; do not guess.\n"
        "- The same entity within this part uses the same `ref`.\n"
        "- Return empty arrays for candidate kinds that have nothing."
    )


def build_user_prompt(
    *,
    type_id: str,
    ot: ObjectType,
    mapping: dict[str, Any],
    link_types: dict[str, LinkType],
    actions: dict[str, OntologyActionType],
    action_schemas: dict[str, dict[str, Any]],
    title: str | None,
    metadata: dict[str, Any],
    chunk_text: str,
) -> str:
    lines = [f"Extract candidates for object type `{ot.name}` ({ot.description or 'no description'})."]
    object_mapping = next(
        (
            om
            for om in mapping.get("objects") or []
            if isinstance(om, dict) and om.get("object_type_id") == type_id
        ),
        None,
    )
    if object_mapping:
        props = list((object_mapping.get("properties") or {}).keys())
        lines.append(f"Object properties to fill: {', '.join(props)}.")
        if object_key_properties(ot):
            lines.append(
                f"Key properties: {', '.join(object_key_properties(ot))} (fill every key property)."
            )
    for lm in links_for_type(mapping, type_id, link_types):
        lt = link_types[str(lm.get("link_type_id"))]
        lines.append(
            f"Link `{link_kind_key(lt)}`: source endpoint {lm['source'].get('from')}, "
            f"target endpoint {lm['target'].get('from')}."
        )
    for am in actions_for_type(mapping, type_id, actions):
        action = actions[str(am.get("action_type_id"))]
        schema = action_schemas.get(action.id) or {}
        mapped = [
            k for k, v in (am.get("params") or {}).items()
            if isinstance(v, dict) and v.get("from") != "manual"
        ]
        lines.append(
            f"Action `{action_kind_key(action)}` ({action.rule_type}): parameters {', '.join(mapped)}; "
            f"target {((am.get('target') or {}).get('from') or 'none')}."
            + (f" Required properties: {', '.join(schema.get('required') or [])}." if schema.get("required") else "")
        )
    if title:
        lines.append(f"Document title: {title}")
    if metadata:
        lines.append(f"Document metadata: {json.dumps(metadata, ensure_ascii=False)[:1500]}")
    lines.append("--- DOCUMENT PART ---")
    lines.append(chunk_text)
    lines.append("--- END DOCUMENT PART ---")
    return "\n".join(lines)
