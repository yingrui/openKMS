"""Extraction pipeline: chunk a source, call the model per object type, merge, validate, store candidates.

A run never writes the ontology. It writes `knowledge_extractor_candidates` only; everything the ontology sees
happens later, through `apply.py`.
"""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.api_model import ApiModel
from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
)
from app.services.knowledge_extractor.checks import CheckContext, evaluate_candidate
from app.services.knowledge_extractor.collect import (
    Collector,
    merge_actions_chunk,
    merge_links_chunk,
    merge_objects_chunk,
    resolve_target_ref,
)
from app.services.knowledge_extractor.context import LoadedTypeContext, read_object_props
from app.services.knowledge_extractor.llm import (
    build_system_prompt,
    build_user_prompt,
    call_extraction_model,
)
from app.services.knowledge_extractor.mapping import build_type_output_schema, type_call_plan
from app.services.knowledge_extractor.sources import load_source_content
from app.services.knowledge_extractor.text import split_markdown

#: Safety cap on candidates materialised from one document (a bad prompt must not flood the queue).
MAX_CANDIDATES_PER_ITEM = 400


async def _persist_candidates(
    db: AsyncSession,
    *,
    run: KnowledgeExtractorRun,
    item: KnowledgeExtractorRunItem,
    collector: Collector,
    type_ctx: LoadedTypeContext,
    mapping: dict[str, Any],
) -> list[KnowledgeExtractorCandidate]:
    created: list[KnowledgeExtractorCandidate] = []
    identity_to_candidate: dict[str, str] = {}

    for identity in collector.object_order[:MAX_CANDIDATES_PER_ITEM]:
        ag = collector.object_aggs[identity]
        ot = type_ctx.object_types[ag.type_id]
        resolved = None
        if ag.key_value and await read_object_props(db, ot, ag.key_value) is not None:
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

    for key in collector.action_order[:MAX_CANDIDATES_PER_ITEM]:
        ag = collector.action_aggs[key]
        target = resolve_target_ref(ag.target, identity_to_candidate) if ag.target else None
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
    for key in collector.link_order[:remaining]:
        ag = collector.link_aggs[key]
        row = KnowledgeExtractorCandidate(
            id=str(uuid.uuid4()),
            run_id=run.id,
            run_item_id=item.id,
            kind="link",
            type_id=ag.type_id,
            data={},
            link_source_ref=resolve_target_ref(ag.source_ref, identity_to_candidate)
            or {"kind": "unresolved"},
            link_target_ref=resolve_target_ref(ag.target_ref, identity_to_candidate)
            or {"kind": "unresolved"},
            evidence=ag.evidence,
            checks=[],
            source="model",
            status="pending",
            history=[],
        )
        db.add(row)
        created.append(row)
    await db.flush()
    return created


async def _evaluate_candidates(
    db: AsyncSession,
    *,
    run: KnowledgeExtractorRun,
    mapping: dict[str, Any],
    type_ctx: LoadedTypeContext,
    created: list[KnowledgeExtractorCandidate],
) -> None:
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


def _item_counts(created: list[KnowledgeExtractorCandidate]) -> dict[str, int]:
    def failed(rule: str) -> int:
        return sum(
            1
            for r in created
            if any(c.get("rule") == rule and not c.get("ok") for c in (r.checks or []))
        )

    return {
        "objects": sum(1 for r in created if r.kind == "object"),
        "links": sum(1 for r in created if r.kind == "link"),
        "actions": sum(1 for r in created if r.kind == "action"),
        "issues": sum(1 for r in created if any(not c.get("ok") for c in (r.checks or []))),
        "evidence_issues": failed("evidence"),
    }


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
    collector = Collector()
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
            for key in ("input_tokens", "output_tokens", "total_tokens", "calls"):
                usage_total[key] += int(usage.get(key) or 0)
            object_mapping = next(
                (
                    om
                    for om in mapping.get("objects") or []
                    if isinstance(om, dict) and om.get("object_type_id") == type_id
                ),
                None,
            )
            chunk_refs: dict[str, str] = {}
            await merge_objects_chunk(
                collector,
                output=output,
                object_mapping=object_mapping,
                ot=ot,
                markdown=markdown,
                chunk_refs=chunk_refs,
            )
            await merge_links_chunk(
                db,
                collector,
                output=output,
                mapping=mapping,
                type_ctx=type_ctx,
                type_id=type_id,
                markdown=markdown,
                chunk_refs=chunk_refs,
                metadata=metadata,
            )
            await merge_actions_chunk(
                db,
                collector,
                output=output,
                mapping=mapping,
                type_ctx=type_ctx,
                type_id=type_id,
                markdown=markdown,
                chunk_refs=chunk_refs,
                metadata=metadata,
            )

    created = await _persist_candidates(
        db, run=run, item=item, collector=collector, type_ctx=type_ctx, mapping=mapping
    )
    await _evaluate_candidates(db, run=run, mapping=mapping, type_ctx=type_ctx, created=created)
    item.counts = _item_counts(created)
    item.usage = usage_total
    item.status = "done"
    item.finished_at = datetime.now(timezone.utc)
    return len(created)
