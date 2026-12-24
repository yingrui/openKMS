"""Extraction pipeline: chunk a source, call the model per object type, merge, validate, store candidates.

A run never writes the ontology. It writes `knowledge_extractor_candidates` only; everything the ontology sees
happens later, through `apply.py`.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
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
from app.models.article import Article
from app.models.document import Document
from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
)
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType, OntologyFunction
from app.services.knowledge_extractor.checks import CheckContext, evaluate_candidate
from app.services.knowledge_extractor.mapping import (
    action_kind_key,
    action_param_schema,
    actions_for_type,
    build_type_output_schema,
    find_existing_matches,
    link_kind_key,
    links_for_type,
    object_key_properties,
    type_call_plan,
)
from app.services.ontology_manager.object_neo4j_store import (
    encode_object_id,
    fetch_object_from_neo4j,
)

CHUNK_MAX_CHARS = 6000
CHUNK_OVERLAP_CHARS = 300
MAX_QUOTE_CHARS = 200
#: Safety cap on candidates materialised from one document (a bad prompt must not flood the queue).
MAX_CANDIDATES_PER_ITEM = 400

_LLM_EXTRACTION_PROFILE = OpenAIModelProfile(
    supports_json_schema_output=False,
    supports_json_object_output=True,
)


# --------------------------------------------------------------------------- text helpers


def split_markdown(
    markdown: str, max_chars: int = CHUNK_MAX_CHARS, overlap: int = CHUNK_OVERLAP_CHARS
) -> list[dict[str, Any]]:
    """Split markdown on headings; oversized sections split on blank lines with a small overlap."""
    text = markdown or ""
    if not text.strip():
        return []
    lines = text.splitlines(keepends=True)
    sections: list[tuple[int, int]] = []
    start = 0
    offset = 0
    for line in lines:
        if line.startswith("#") and offset > start:
            sections.append((start, offset))
            start = offset
        offset += len(line)
    sections.append((start, len(text)))

    chunks: list[dict[str, Any]] = []

    def emit(a: int, b: int) -> None:
        piece = text[a:b]
        if piece.strip():
            chunks.append({"start": a, "end": b, "text": piece})

    for a, b in sections:
        if b - a <= max_chars:
            emit(a, b)
            continue
        piece_start = a
        cursor = a
        while cursor < b:
            window = text[cursor : min(b, cursor + max_chars)]
            next_break = window.rfind("\n\n")
            if next_break <= 0 or cursor + next_break >= b:
                next_break = len(window)
            end = cursor + next_break
            emit(piece_start, end)
            if end >= b:
                break
            piece_start = max(a, end - overlap)
            cursor = end
    return chunks


def _normalized_with_map(text: str) -> tuple[str, list[int]]:
    out: list[str] = []
    index_map: list[int] = []
    previous_space = False
    for i, ch in enumerate(text):
        if ch.isspace():
            if previous_space:
                continue
            out.append(" ")
            index_map.append(i)
            previous_space = True
        else:
            out.append(ch)
            index_map.append(i)
            previous_space = False
    return "".join(out), index_map


def locate_quote(markdown: str, quote: str) -> tuple[int, int] | None:
    """Find `quote` in the source text, tolerating whitespace differences. Returns offsets in `markdown`."""
    needle = (quote or "").strip()
    if not needle:
        return None
    direct = markdown.find(needle)
    if direct >= 0:
        return direct, direct + len(needle)
    norm_text, index_map = _normalized_with_map(markdown)
    norm_needle, _ = _normalized_with_map(needle)
    found = norm_text.find(norm_needle)
    if found < 0 or not norm_needle:
        return None
    start = index_map[found]
    end = index_map[found + len(norm_needle) - 1] + 1
    return start, end


# --------------------------------------------------------------------------- model calls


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


async def resolve_run_model(db: AsyncSession, profile_model_id: str | None, channel: Any) -> ApiModel:
    model_id = profile_model_id or getattr(channel, "extraction_model_id", None)
    if not model_id:
        raise ValueError(
            "no extraction model is configured: set one on the profile or on the channel's extraction settings"
        )
    return await load_chat_model(db, str(model_id))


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
    own_links = links_for_type(mapping, type_id, link_types)
    for lm in own_links:
        lt = link_types[str(lm.get("link_type_id"))]
        lines.append(
            f"Link `{link_kind_key(lt)}`: source endpoint {lm['source'].get('from')}, "
            f"target endpoint {lm['target'].get('from')}."
        )
    own_actions = actions_for_type(mapping, type_id, actions)
    for am in own_actions:
        action = actions[str(am.get("action_type_id"))]
        schema = action_schemas.get(action.id) or {}
        lines.append(
            f"Action `{action_kind_key(action)}` ({action.rule_type}): parameters "
            f"{', '.join(k for k, v in (am.get('params') or {}).items() if isinstance(v, dict) and v.get('from') != 'manual')}; "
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


# --------------------------------------------------------------------------- extraction context


@dataclass
class LoadedTypeContext:
    object_types: dict[str, ObjectType] = field(default_factory=dict)
    link_types: dict[str, LinkType] = field(default_factory=dict)
    actions: dict[str, OntologyActionType] = field(default_factory=dict)
    action_schemas: dict[str, dict[str, Any]] = field(default_factory=dict)


async def load_type_context(
    db: AsyncSession, mapping: dict[str, Any], all_objects: dict[str, ObjectType] | None = None
) -> LoadedTypeContext:
    ctx = LoadedTypeContext()
    if all_objects is not None:
        ctx.object_types.update(all_objects)
    type_ids: set[str] = set()
    link_ids: set[str] = set()
    action_ids: set[str] = set()
    for om in mapping.get("objects") or []:
        if isinstance(om, dict) and om.get("object_type_id"):
            type_ids.add(str(om["object_type_id"]))
    for lm in mapping.get("links") or []:
        if isinstance(lm, dict) and lm.get("link_type_id"):
            link_ids.add(str(lm["link_type_id"]))
    for am in mapping.get("actions") or []:
        if isinstance(am, dict) and am.get("action_type_id"):
            action_ids.add(str(am["action_type_id"]))

    if link_ids:
        for lt in (await db.execute(select(LinkType).where(LinkType.id.in_(link_ids)))).scalars().all():
            ctx.link_types[lt.id] = lt
            type_ids.add(lt.source_object_type_id)
            type_ids.add(lt.target_object_type_id)
    if action_ids:
        for at in (
            await db.execute(select(OntologyActionType).where(OntologyActionType.id.in_(action_ids)))
        ).scalars().all():
            ctx.actions[at.id] = at
            type_ids.add(at.object_type_id)
    missing_types = {t for t in type_ids if t not in ctx.object_types}
    if missing_types:
        for ot in (await db.execute(select(ObjectType).where(ObjectType.id.in_(missing_types)))).scalars().all():
            ctx.object_types[ot.id] = ot

    fn_ids = {a.function_id for a in ctx.actions.values() if a.rule_type == "function" and a.function_id}
    functions: dict[str, OntologyFunction] = {}
    if fn_ids:
        for fn in (await db.execute(select(OntologyFunction).where(OntologyFunction.id.in_(fn_ids)))).scalars().all():
            functions[fn.id] = fn
    for at in ctx.actions.values():
        ot = ctx.object_types.get(at.object_type_id)
        if not ot:
            continue
        fn_schema: dict | None = None
        if at.rule_type == "function" and at.function_id:
            fn = functions.get(at.function_id)
            if fn and fn.published_version_id:
                from app.models.ontology_function import OntologyFunctionVersion

                ver = await db.get(OntologyFunctionVersion, fn.published_version_id)
                if ver and isinstance(ver.input_schema, dict):
                    fn_schema = ver.input_schema
        ctx.action_schemas[at.id] = action_param_schema(at, ot, fn_schema)
    return ctx


async def load_source_content(
    db: AsyncSession, source_kind: str, source_id: str
) -> tuple[str | None, str, dict[str, Any]] | None:
    if source_kind == "document":
        doc = await db.get(Document, source_id)
        if not doc:
            return None
        return doc.name, doc.markdown or "", dict(doc.doc_metadata or {})
    if source_kind == "article":
        art = await db.get(Article, source_id)
        if not art:
            return None
        return art.name, art.markdown or "", dict(art.article_metadata or {})
    return None


def _metadata_values(metadata: dict[str, Any], field_name: str) -> list[Any]:
    value = metadata.get(field_name)
    if value is None:
        return []
    if isinstance(value, list):
        return [v for v in value if v not in (None, "")]
    return [value]


async def _read_object_props(db: AsyncSession, ot: ObjectType, object_id: str) -> dict[str, Any] | None:
    props = await fetch_object_from_neo4j(db, ot, object_id)
    if props is not None:
        return dict(props)
    row = await db.get(ObjectInstance, object_id)
    if row and row.object_type_id == ot.id:
        return dict(row.data or {})
    return None


# --------------------------------------------------------------------------- merge state


def _normalized_hash(value: Any) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()
    ).hexdigest()[:32]


def _earlier_evidence(a: dict | None, b: dict | None) -> dict | None:
    if not a:
        return b
    if not b:
        return a
    sa = a.get("start")
    sb = b.get("start")
    if sa is None:
        return b if sb is not None else a
    if sb is None:
        return a
    return a if sa <= sb else b


def _merge_properties(target: dict[str, Any], incoming: dict[str, Any]) -> list[dict[str, Any]]:
    conflicts: list[dict[str, Any]] = []
    for key, value in incoming.items():
        if value in (None, ""):
            continue
        if key not in target:
            target[key] = value
            continue
        existing = target[key]
        if existing == value:
            continue
        if str(existing) == str(value):
            continue
        conflicts.append({"property": key, "values": [existing, value]})
    return conflicts


@dataclass
class _ObjectAgg:
    identity: str
    type_id: str
    properties: dict[str, Any]
    conflicts: list[dict[str, Any]]
    evidence: dict[str, Any] | None
    key_value: str | None


@dataclass
class _LinkAgg:
    key: str
    type_id: str
    source_ref: dict[str, Any]
    target_ref: dict[str, Any]
    evidence: dict[str, Any] | None


@dataclass
class _ActionAgg:
    key: str
    type_id: str
    params: dict[str, Any]
    conflicts: list[dict[str, Any]]
    target: dict[str, Any] | None
    possible_matches: list[dict[str, Any]]
    before_values: dict[str, Any] | None
    evidence: dict[str, Any] | None


def _candidate_kind_key(item: dict[str, Any], field_name: str) -> str:
    return str(item.get(field_name) or "").strip()


async def extract_item_candidates(
    db: AsyncSession,
    *,
    run: KnowledgeExtractorRun,
    item: KnowledgeExtractorRunItem,
    mapping: dict[str, Any],
    type_ctx: LoadedTypeContext,
    model: ApiModel,
) -> int:
    """Run extraction for one source; write candidates; returns how many were created."""
    loaded = await load_source_content(db, item.source_kind, item.source_id)
    if loaded is None:
        raise ValueError(f"source {item.source_kind}/{item.source_id} no longer exists")
    title, markdown, metadata = loaded
    item.title = title
    if not markdown.strip():
        item.status = "skipped"
        item.error = "source has no markdown"
        return 0
    item.content_sha256 = hashlib.sha256(markdown.encode()).hexdigest()
    chunks = split_markdown(markdown)
    if not chunks:
        item.status = "skipped"
        item.error = "no text segments"
        return 0

    call_types = type_call_plan(mapping, type_ctx.actions)
    object_aggs: dict[str, _ObjectAgg] = {}
    object_order: list[str] = []
    link_aggs: dict[str, _LinkAgg] = {}
    link_order: list[str] = []
    action_aggs: dict[str, _ActionAgg] = {}
    action_order: list[str] = []
    usage_total = {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "calls": 0}

    for chunk in chunks:
        for type_id in call_types:
            ot = type_ctx.object_types.get(type_id)
            if not ot:
                continue
            schema = build_type_output_schema(
                mapping,
                type_id,
                object_types=type_ctx.object_types,
                link_types=type_ctx.link_types,
                actions=type_ctx.actions,
                action_schemas=type_ctx.action_schemas,
            )
            if not schema.get("properties"):
                continue
            user_prompt = build_user_prompt(
                type_id=type_id,
                ot=ot,
                mapping=mapping,
                link_types=type_ctx.link_types,
                actions=type_ctx.actions,
                action_schemas=type_ctx.action_schemas,
                title=title,
                metadata=metadata,
                chunk_text=chunk["text"],
            )
            output, usage = await call_extraction_model(
                model, schema, build_system_prompt(), user_prompt
            )
            usage_total["input_tokens"] += int(usage.get("input_tokens") or 0)
            usage_total["output_tokens"] += int(usage.get("output_tokens") or 0)
            usage_total["total_tokens"] += int(usage.get("total_tokens") or 0)
            usage_total["calls"] += 1

            object_mapping = next(
                (
                    om
                    for om in mapping.get("objects") or []
                    if isinstance(om, dict) and om.get("object_type_id") == type_id
                ),
                None,
            )
            mapped_props = set((object_mapping or {}).get("properties", {}).keys())
            chunk_refs: dict[str, str] = {}

            # --- objects in this chunk ------------------------------------
            for raw in output.get("objects") or []:
                if not isinstance(raw, dict):
                    continue
                ref = str(raw.get("ref") or "").strip()
                incoming = {
                    k: v
                    for k, v in (raw.get("properties") or {}).items()
                    if k in mapped_props and v not in (None, "")
                }
                if not incoming:
                    continue
                quote = str(raw.get("quote") or "").strip()[:MAX_QUOTE_CHARS]
                located = locate_quote(markdown, quote) if quote else None
                evidence = (
                    {"quote": quote, "start": located[0], "end": located[1]}
                    if located
                    else {"quote": quote, "start": None, "end": None}
                )
                key_value = None
                key_props = object_key_properties(ot)
                if key_props and all(incoming.get(k) not in (None, "") for k in key_props):
                    key_value = encode_object_id([incoming[k] for k in key_props])
                identity = (
                    f"key:{type_id}:{key_value}"
                    if key_value
                    else f"hash:{type_id}:{_normalized_hash(incoming)}"
                )
                if ref:
                    chunk_refs[ref] = identity
                existing = object_aggs.get(identity)
                if existing is None:
                    ag = _ObjectAgg(
                        identity=identity,
                        type_id=type_id,
                        properties=dict(incoming),
                        conflicts=[],
                        evidence=evidence,
                        key_value=key_value,
                    )
                    object_aggs[identity] = ag
                    object_order.append(identity)
                else:
                    existing.conflicts.extend(_merge_properties(existing.properties, incoming))
                    existing.evidence = _earlier_evidence(existing.evidence, evidence)

            # --- links in this chunk --------------------------------------
            own_links = {
                link_kind_key(type_ctx.link_types[str(lm["link_type_id"])]): lm
                for lm in links_for_type(mapping, type_id, type_ctx.link_types)
                if str(lm.get("link_type_id")) in type_ctx.link_types
            }
            for raw in output.get("links") or []:
                if not isinstance(raw, dict):
                    continue
                lm = own_links.get(_candidate_kind_key(raw, "link_type"))
                if not lm:
                    continue
                lt = type_ctx.link_types[str(lm["link_type_id"])]
                quote = str(raw.get("quote") or "").strip()[:MAX_QUOTE_CHARS]
                located = locate_quote(markdown, quote) if quote else None
                evidence = (
                    {"quote": quote, "start": located[0], "end": located[1]}
                    if located
                    else {"quote": quote, "start": None, "end": None}
                )
                endpoints: dict[str, list[dict[str, Any]]] = {}
                for side in ("source", "target"):
                    endpoint_ot_id = (
                        lt.source_object_type_id if side == "source" else lt.target_object_type_id
                    )
                    endpoint_ot = type_ctx.object_types.get(endpoint_ot_id)
                    if not endpoint_ot:
                        endpoints[side] = [{"kind": "unresolved"}]
                        continue
                    spec = lm.get(side) or {}
                    ref = str(raw.get(f"{side}_ref") or "").strip()
                    identities = chunk_refs.get(ref) if ref else None
                    if identities:
                        endpoints[side] = [
                            {"kind": "candidate_identity", "identity": identities}
                        ]
                        continue
                    if spec.get("from") == "metadata":
                        values = _metadata_values(metadata, str(spec.get("field") or ""))
                        refs = [
                            {"kind": "existing", "object_id": str(v), "object_type_id": endpoint_ot_id}
                            for v in values
                        ]
                        endpoints[side] = refs or [{"kind": "unresolved"}]
                        continue
                    lookup = raw.get(f"{side}_lookup")
                    if not isinstance(lookup, dict) or not lookup:
                        endpoints[side] = [{"kind": "unresolved"}]
                        continue
                    matches = await find_existing_matches(db, endpoint_ot, lookup)
                    if len(matches) == 1:
                        endpoints[side] = [
                            {
                                "kind": "existing",
                                "object_id": matches[0]["id"],
                                "object_type_id": endpoint_ot_id,
                            }
                        ]
                    else:
                        endpoints[side] = [
                            {
                                "kind": "unresolved",
                                "lookup": lookup,
                                "possible_matches": [
                                    {"id": m["id"], "label": m["label"]} for m in matches
                                ],
                            }
                        ]
                for src in endpoints.get("source") or [{"kind": "unresolved"}]:
                    for tgt in endpoints.get("target") or [{"kind": "unresolved"}]:
                        key = f"{lt.id}|{json.dumps(src, sort_keys=True)}|{json.dumps(tgt, sort_keys=True)}"
                        if key not in link_aggs:
                            link_aggs[key] = _LinkAgg(
                                key=key,
                                type_id=lt.id,
                                source_ref=src,
                                target_ref=tgt,
                                evidence=evidence,
                            )
                            link_order.append(key)
                        else:
                            link_aggs[key].evidence = _earlier_evidence(
                                link_aggs[key].evidence, evidence
                            )

            # --- actions in this chunk ------------------------------------
            own_actions = {
                action_kind_key(type_ctx.actions[str(am["action_type_id"])]): am
                for am in actions_for_type(mapping, type_id, type_ctx.actions)
                if str(am.get("action_type_id")) in type_ctx.actions
            }
            for raw in output.get("actions") or []:
                if not isinstance(raw, dict):
                    continue
                am = own_actions.get(_candidate_kind_key(raw, "action_type"))
                if not am:
                    continue
                action = type_ctx.actions[str(am["action_type_id"])]
                action_ot = type_ctx.object_types.get(action.object_type_id)
                if not action_ot:
                    continue
                quote = str(raw.get("quote") or "").strip()[:MAX_QUOTE_CHARS]
                located = locate_quote(markdown, quote) if quote else None
                evidence = (
                    {"quote": quote, "start": located[0], "end": located[1]}
                    if located
                    else {"quote": quote, "start": None, "end": None}
                )
                raw_params = raw.get("params") or {}
                params: dict[str, Any] = {}
                for pname, spec in (am.get("params") or {}).items():
                    if not isinstance(spec, dict):
                        continue
                    origin = spec.get("from")
                    if origin == "constant":
                        params[pname] = spec.get("value")
                    elif origin == "metadata":
                        values = _metadata_values(metadata, str(spec.get("field") or ""))
                        if values:
                            params[pname] = values[0]
                    elif origin == "text":
                        value = raw_params.get(pname) if isinstance(raw_params, dict) else None
                        if value not in (None, ""):
                            params[pname] = value
                    # manual params are filled by the reviewer
                if not params:
                    continue

                target: dict[str, Any] | None = None
                possible_matches: list[dict[str, Any]] = []
                before_values: dict[str, Any] | None = None
                if action.rule_type != "object_create":
                    spec = am.get("target") or {}
                    target_ref = str(raw.get("target_ref") or "").strip()
                    identity = chunk_refs.get(target_ref) if target_ref else None
                    if identity and spec.get("from") != "metadata":
                        target = {"kind": "candidate_identity", "identity": identity}
                    elif spec.get("from") == "metadata":
                        values = _metadata_values(metadata, str(spec.get("field") or ""))
                        if len(values) == 1:
                            target = {
                                "kind": "existing",
                                "object_id": str(values[0]),
                                "object_type_id": action.object_type_id,
                            }
                        else:
                            possible_matches = [
                                {"id": str(v), "label": str(v)} for v in values[:5]
                            ]
                            target = {"kind": "unresolved", "possible_matches": possible_matches}
                    else:
                        lookup = raw.get("target_lookup")
                        if not isinstance(lookup, dict) or not lookup:
                            target = {"kind": "unresolved"}
                        else:
                            matches = await find_existing_matches(db, action_ot, lookup)
                            if len(matches) == 1:
                                target = {
                                    "kind": "existing",
                                    "object_id": matches[0]["id"],
                                    "object_type_id": action.object_type_id,
                                }
                            else:
                                possible_matches = [
                                    {"id": m["id"], "label": m["label"]} for m in matches
                                ]
                                target = {
                                    "kind": "unresolved",
                                    "lookup": lookup,
                                    "possible_matches": possible_matches,
                                }
                    if target and target.get("kind") == "existing":
                        before_values = await _read_object_props(
                            db, action_ot, str(target["object_id"])
                        )

                key = (
                    f"{action.id}|{json.dumps(target, sort_keys=True, default=str)}|"
                    f"{_normalized_hash(params)}"
                )
                if key not in action_aggs:
                    action_aggs[key] = _ActionAgg(
                        key=key,
                        type_id=action.id,
                        params=params,
                        conflicts=[],
                        target=target,
                        possible_matches=possible_matches,
                        before_values=before_values,
                        evidence=evidence,
                    )
                    action_order.append(key)
                else:
                    ag = action_aggs[key]
                    ag.conflicts.extend(_merge_properties(ag.params, params))
                    ag.evidence = _earlier_evidence(ag.evidence, evidence)
                    if before_values and not ag.before_values:
                        ag.before_values = before_values

    # ----------------------------------------------------------------- persist candidates
    created: list[KnowledgeExtractorCandidate] = []
    identity_to_candidate: dict[str, str] = {}

    for identity in object_order[:MAX_CANDIDATES_PER_ITEM]:
        ag = object_aggs[identity]
        ot = type_ctx.object_types[ag.type_id]
        resolved = None
        if ag.key_value:
            if await _read_object_props(db, ot, ag.key_value) is not None:
                resolved = ag.key_value
        row = KnowledgeExtractorCandidate(
            id=str(uuid.uuid4()),
            run_id=run.id,
            run_item_id=item.id,
            kind="object",
            type_id=ag.type_id,
            data={"properties": ag.properties, "conflicts": ag.conflicts},
            key_value=ag.key_value,
            resolved_object_id=resolved,
            evidence=ag.evidence,
            checks=[],
            source="model",
            status="pending",
            history=[],
        )
        db.add(row)
        created.append(row)
        identity_to_candidate[ag.identity] = row.id

    def _resolve_target_ref(ref: dict[str, Any] | None) -> dict[str, Any] | None:
        if not ref:
            return None
        if ref.get("kind") == "candidate_identity":
            cid = identity_to_candidate.get(str(ref.get("identity")))
            if cid:
                return {"kind": "candidate", "candidate_id": cid}
            return {"kind": "unresolved"}
        return ref

    for key in action_order[:MAX_CANDIDATES_PER_ITEM]:
        ag = action_aggs[key]
        target = _resolve_target_ref(ag.target) if ag.target else None
        if ag.target and ag.target.get("kind") == "candidate_identity" and target and target.get(
            "kind"
        ) == "unresolved":
            ag.possible_matches = []
        row = KnowledgeExtractorCandidate(
            id=str(uuid.uuid4()),
            run_id=run.id,
            run_item_id=item.id,
            kind="action",
            type_id=ag.type_id,
            data={"params": ag.params, "conflicts": ag.conflicts},
            action_target=target,
            possible_matches=ag.possible_matches or None,
            before_values=ag.before_values,
            evidence=ag.evidence,
            checks=[],
            source="model",
            status="pending",
            history=[],
        )
        db.add(row)
        created.append(row)

    remaining = max(0, MAX_CANDIDATES_PER_ITEM - len(created))
    for key in link_order[:remaining]:
        ag = link_aggs[key]
        source_ref = _resolve_target_ref(ag.source_ref) or {"kind": "unresolved"}
        target_ref = _resolve_target_ref(ag.target_ref) or {"kind": "unresolved"}
        row = KnowledgeExtractorCandidate(
            id=str(uuid.uuid4()),
            run_id=run.id,
            run_item_id=item.id,
            kind="link",
            type_id=ag.type_id,
            data={},
            link_source_ref=source_ref,
            link_target_ref=target_ref,
            evidence=ag.evidence,
            checks=[],
            source="model",
            status="pending",
            history=[],
        )
        db.add(row)
        created.append(row)

    await db.flush()

    # ----------------------------------------------------------------- checks
    check_ctx = CheckContext(
        db=db,
        object_types=type_ctx.object_types,
        link_types=type_ctx.link_types,
        actions=type_ctx.actions,
        action_schemas=type_ctx.action_schemas,
        mapping=mapping,
        run_candidates={
            row.id: {"kind": row.kind, "type_id": row.type_id, "status": row.status}
            for row in created
        },
    )
    for row in created:
        row.checks = await evaluate_candidate(row, check_ctx)

    def _count(rule: str) -> int:
        return sum(
            1
            for r in created
            if any(c.get("rule") == rule and not c.get("ok") for c in (r.checks or []))
        )

    item.counts = {
        "objects": sum(1 for r in created if r.kind == "object"),
        "links": sum(1 for r in created if r.kind == "link"),
        "actions": sum(1 for r in created if r.kind == "action"),
        "issues": sum(1 for r in created if any(not c.get("ok") for c in (r.checks or []))),
        "evidence_issues": _count("evidence"),
    }
    item.usage = usage_total
    item.status = "done"
    item.finished_at = datetime.now(timezone.utc)
    return len(created)
