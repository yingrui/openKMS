"""Revert what a run applied: delete created objects/links and write back previous values where safe."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import delete as sa_delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import KnowledgeExtractorCandidate, KnowledgeExtractorRun
from app.models.link_instance import LinkInstance
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionLog, OntologyActionType
from app.services.identity.acl.caller import Caller
from app.services.knowledge_extractor.apply.common import (
    ApplyBlocked,
    actor_entry,
    append_history,
    delete_sources,
    now,
    ordered_candidates,
    type_write_blocked,
)
from app.services.knowledge_extractor.context import read_object_props
from app.services.ontology_manager.edit_apply_service import apply_edit_batch_to_objects
from app.services.ontology_manager.object_neo4j_store import (
    sync_edit_apply_result_to_neo4j,
    sync_link_instances_to_neo4j,
    sync_queue_ids_to_neo4j,
)

REVERT_ORDER = {"link": 0, "action": 1, "object": 2}


# --------------------------------------------------------------------------- revert


async def _delete_created_object(
    db: AsyncSession, cand: KnowledgeExtractorCandidate, object_id: str
) -> tuple[str, str | None]:
    row = await db.get(ObjectInstance, object_id)
    if not row:
        return "skipped", "object no longer exists"
    if cand.applied_at and row.updated_at and row.updated_at > cand.applied_at:
        return "skipped", "object was modified after this run"
    ot = await db.get(ObjectType, row.object_type_id)
    await db.execute(
        sa_delete(LinkInstance).where(
            or_(
                LinkInstance.source_object_id == row.id,
                LinkInstance.target_object_id == row.id,
            )
        )
    )
    await db.delete(row)
    await db.flush()
    if ot:
        await sync_queue_ids_to_neo4j(db, ot, upsert_ids=[], delete_ids=[row.id])
    await delete_sources(db, cand.id)
    return "reverted", None


async def _revert_link(
    db: AsyncSession, cand: KnowledgeExtractorCandidate
) -> tuple[str, str | None]:
    link = await db.get(LinkInstance, cand.result_object_id or "")
    if not link:
        return "skipped", "link no longer exists"
    lt = await db.get(LinkType, cand.type_id)
    source_type = await db.get(ObjectType, lt.source_object_type_id) if lt else None
    target_type = await db.get(ObjectType, lt.target_object_type_id) if lt else None
    endpoints = (link.source_object_id, link.target_object_id)
    await db.delete(link)
    await db.flush()
    if lt and source_type and target_type:
        await sync_link_instances_to_neo4j(db, lt, source_type, target_type, upsert=[], delete=[endpoints])
    await delete_sources(db, cand.id)
    return "reverted", None


async def _revert_object(
    db: AsyncSession, cand: KnowledgeExtractorCandidate
) -> tuple[str, str | None]:
    if cand.resolved_object_id or not cand.result_object_id:
        await delete_sources(db, cand.id)
        return "reverted", None
    return await _delete_created_object(db, cand, cand.result_object_id)


async def _revert_modify_action(
    db: AsyncSession,
    cand: KnowledgeExtractorCandidate,
    ot: ObjectType,
    at: OntologyActionType,
    actor_sub: str | None,
) -> tuple[str, str | None]:
    target_id = ((cand.action_target or {}).get("object_id")) or None
    before = cand.before_values or {}
    params = dict((cand.data or {}).get("params") or {})
    current = await read_object_props(db, ot, target_id) if target_id else None
    if not current:
        return "skipped", "target object no longer exists"
    changed = [
        k for k in params if k in before and str(current.get(k)) != str(params.get(k))
    ]
    if changed:
        return "skipped", "target was changed after apply: " + ", ".join(sorted(changed))
    restore = {k: before[k] for k in params if k in before}
    if not restore:
        return "skipped", "no previous values recorded"
    result = await apply_edit_batch_to_objects(
        db,
        [
            {
                "op": "modify",
                "object_type": ot.name,
                "primary_key": target_id,
                "properties": restore,
            }
        ],
        allowed_object_type_id=at.object_type_id,
    )
    if result.errors:
        return "skipped", "; ".join(result.errors)
    await db.flush()
    await sync_edit_apply_result_to_neo4j(db, ot, result.as_dict())
    db.add(
        OntologyActionLog(
            id=uuid.uuid4().hex,
            action_type_id=at.id,
            object_id=target_id,
            object_label=target_id,
            caller_user_id=actor_sub,
            status="ok",
            input_payload=restore,
            output_payload={"edits": result.as_dict()},
        )
    )
    return "reverted", None


async def _revert_action(
    db: AsyncSession, cand: KnowledgeExtractorCandidate, actor_sub: str | None
) -> tuple[str, str | None]:
    at = await db.get(OntologyActionType, cand.type_id)
    if at is None:
        return "skipped", "action type no longer exists"
    if at.rule_type == "object_create":
        return await _delete_created_object(db, cand, cand.result_object_id or "")
    if at.rule_type == "object_modify":
        ot = await db.get(ObjectType, at.object_type_id)
        if not ot:
            return "skipped", "object type no longer exists"
        return await _revert_modify_action(db, cand, ot, at, actor_sub)
    return (
        "not_revertible",
        f"{at.rule_type} actions are not auto-reverted (external effects)",
    )


async def _revert_candidate(
    db: AsyncSession, cand: KnowledgeExtractorCandidate, actor_sub: str | None
) -> tuple[str, str | None]:
    if cand.kind == "link":
        return await _revert_link(db, cand)
    if cand.kind == "object":
        return await _revert_object(db, cand)
    if cand.kind == "action":
        return await _revert_action(db, cand, actor_sub)
    return "skipped", f"unknown candidate kind {cand.kind}"


async def revert_run(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    *,
    actor_sub: str | None,
    actor_name: str | None,
    actor_via: str | None,
    caller: Caller | None = None,
) -> dict[str, Any]:
    if run.status not in ("applied", "partially_applied", "reverted", "partially_reverted"):
        raise ApplyBlocked(f"run status is {run.status}; only an applied run can be reverted")
    run_id = run.id
    ids = list(
        (
            await db.execute(
                select(KnowledgeExtractorCandidate.id).where(
                    KnowledgeExtractorCandidate.run_id == run_id,
                    KnowledgeExtractorCandidate.status == "applied",
                )
            )
        ).scalars().all()
    )
    ordered = await ordered_candidates(db, run_id, ids, REVERT_ORDER)

    reverted: list[str] = []
    skipped: list[dict[str, Any]] = []
    not_revertible: list[dict[str, Any]] = []
    actor = actor_entry(actor_sub, actor_name, actor_via)

    for cand in ordered:
        cid = cand.id
        try:
            blocked = await type_write_blocked(db, caller, cand.kind, cand.type_id)
            if blocked:
                raise ApplyBlocked(blocked)
            status, note = await _revert_candidate(db, cand, actor_sub)
            if status == "not_revertible":
                not_revertible.append({"candidate_id": cid, "reason": note or ""})
                continue
            if status == "skipped":
                skipped.append({"candidate_id": cid, "reason": note or ""})
                cand.revert_note = note
                await db.commit()
                continue
            cand.status = "reverted"
            cand.reverted_at = now()
            cand.reverted_by = actor_sub
            cand.revert_note = None
            append_history(cand, {"at": now().isoformat(), "actor": actor, "action": "revert"})
            await db.commit()
            reverted.append(cid)
        except Exception as exc:  # noqa: BLE001
            await db.rollback()
            cand = await db.get(KnowledgeExtractorCandidate, cid)
            if cand is not None:
                cand.revert_note = f"{type(exc).__name__}: {exc}"[:1000]
                await db.commit()
            skipped.append({"candidate_id": cid, "reason": f"{type(exc).__name__}: {exc}"[:1000]})

    run = await db.get(KnowledgeExtractorRun, run_id)
    if run is not None:
        if reverted:
            run.reverted_at = now()
            run.reverted_by = actor_sub
            run.status = "reverted" if not skipped and not not_revertible else "partially_reverted"
        else:
            run.status = "partially_reverted"
        await db.commit()
    return {
        "status": run.status if run else "unknown",
        "reverted": reverted,
        "skipped": skipped,
        "not_revertible": not_revertible,
    }
