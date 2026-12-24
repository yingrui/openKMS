"""Apply accepted candidates to the ontology (objects, links, Actions) and record provenance."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import KnowledgeExtractorCandidate, KnowledgeExtractorRun
from app.models.link_instance import LinkInstance
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionType, OntologyFunction
from app.services.identity.acl.caller import Caller
from app.services.knowledge_extractor.apply.common import (
    ApplyBlocked,
    actor_entry,
    append_history,
    fresh_checks,
    now,
    ordered_candidates,
    type_write_blocked,
    write_source,
)
from app.services.knowledge_extractor.checks import has_blocking_issue
from app.services.knowledge_extractor.context import read_object_props
from app.services.ontology_manager.object_neo4j_store import (
    fetch_object_from_neo4j,
    sync_link_instances_to_neo4j,
    sync_queue_ids_to_neo4j,
)

APPLY_ORDER = {"object": 0, "action": 1, "link": 2}


# --------------------------------------------------------------------------- apply


async def _apply_object(
    db: AsyncSession, run: KnowledgeExtractorRun, cand: KnowledgeExtractorCandidate
) -> str:
    ot = await db.get(ObjectType, cand.type_id)
    if not ot:
        raise ApplyBlocked("object type no longer exists")
    props = dict((cand.data or {}).get("properties") or {})
    if cand.resolved_object_id:
        if await read_object_props(db, ot, cand.resolved_object_id) is None:
            raise ApplyBlocked(f"matched object {cand.resolved_object_id} is gone")
        return cand.resolved_object_id
    if cand.key_value and await read_object_props(db, ot, cand.key_value) is not None:
        cand.resolved_object_id = cand.key_value
        return cand.key_value
    if ot.dataset_id:
        raise ApplyBlocked(
            f"'{ot.name}' is dataset-backed; create it through a Create Action instead of an object candidate"
        )
    object_id = str(uuid.uuid4())
    db.add(ObjectInstance(id=object_id, object_type_id=ot.id, data=props))
    await db.flush()
    try:
        await sync_queue_ids_to_neo4j(db, ot, upsert_ids=[object_id], delete_ids=[])
    except Exception as e:
        raise ApplyBlocked(f"graph sync failed: {e}") from e
    return object_id


async def _resolve_endpoint_ref(db: AsyncSession, ref: dict[str, Any] | None) -> str:
    if not isinstance(ref, dict):
        raise ApplyBlocked("endpoint is unresolved")
    if ref.get("kind") == "existing":
        object_id = str(ref.get("object_id") or "").strip()
        if not object_id:
            raise ApplyBlocked("endpoint has no object id")
        return object_id
    if ref.get("kind") == "candidate":
        other = await db.get(KnowledgeExtractorCandidate, str(ref.get("candidate_id") or ""))
        if not other or not other.result_object_id:
            raise ApplyBlocked("linked object candidate is not applied")
        return other.result_object_id
    raise ApplyBlocked(f"endpoint kind {ref.get('kind')} is unresolved")


async def _apply_link(
    db: AsyncSession, run: KnowledgeExtractorRun, cand: KnowledgeExtractorCandidate
) -> str:
    lt = await db.get(LinkType, cand.type_id)
    if not lt:
        raise ApplyBlocked("link type no longer exists")
    if lt.cardinality == "many-to-many" and lt.dataset_id:
        raise ApplyBlocked("links come from the junction table dataset; add/remove rows there")
    source_type = await db.get(ObjectType, lt.source_object_type_id)
    target_type = await db.get(ObjectType, lt.target_object_type_id)
    if not source_type or not target_type:
        raise ApplyBlocked("link type references a missing object type")
    source_id = await _resolve_endpoint_ref(db, cand.link_source_ref)
    target_id = await _resolve_endpoint_ref(db, cand.link_target_ref)
    if await fetch_object_from_neo4j(db, source_type, source_id) is None:
        raise ApplyBlocked(f"source object {source_id} is not in the ontology graph yet")
    if await fetch_object_from_neo4j(db, target_type, target_id) is None:
        raise ApplyBlocked(f"target object {target_id} is not in the ontology graph yet")
    link = LinkInstance(
        id=str(uuid.uuid4()),
        link_type_id=lt.id,
        source_object_id=source_id,
        target_object_id=target_id,
    )
    db.add(link)
    await db.flush()
    try:
        await sync_link_instances_to_neo4j(
            db, lt, source_type, target_type, upsert=[(source_id, target_id)], delete=[]
        )
    except Exception as e:
        raise ApplyBlocked(f"graph sync failed: {e}") from e
    return link.id


async def _apply_action(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    cand: KnowledgeExtractorCandidate,
    *,
    actor_sub: str | None,
    actor_name: str | None,
    caller_token: str | None,
) -> tuple[str | None, str | None]:
    """Returns (action_log_id, result_object_id)."""
    from app.services.function_editor import execution_service

    at = await db.get(OntologyActionType, cand.type_id)
    if not at:
        raise ApplyBlocked("action type no longer exists")
    ot = await db.get(ObjectType, at.object_type_id)
    if not ot:
        raise ApplyBlocked("action type has no object type")
    params = dict((cand.data or {}).get("params") or {})

    object_id: str | None = None
    if at.rule_type != "object_create":
        target = cand.action_target or {}
        if target.get("kind") == "existing":
            object_id = str(target.get("object_id") or "").strip()
        elif target.get("kind") == "candidate":
            other = await db.get(KnowledgeExtractorCandidate, str(target.get("candidate_id") or ""))
            object_id = other.result_object_id if other else None
        if not object_id:
            raise ApplyBlocked("target object is unresolved")
        current = await read_object_props(db, ot, object_id)
        if current is None:
            raise ApplyBlocked(f"target object {object_id} is not in the ontology")
        before = cand.before_values or {}
        changed = [
            k for k in params if k in before and str(current.get(k)) != str(before.get(k))
        ]
        if changed:
            raise ApplyBlocked("target changed since the run: " + ", ".join(sorted(changed)))

    if at.rule_type in ("object_create", "object_modify", "object_delete"):
        resp = await execution_service.execute_builtin_action_and_audit(
            db,
            at,
            ot,
            input_payload=params,
            object_id=object_id,
            caller_user_id=actor_sub,
            caller_name=actor_name,
        )
    elif at.rule_type == "function":
        if not at.function_id:
            raise ApplyBlocked("action has no bound function")
        if not await db.get(OntologyFunction, at.function_id):
            raise ApplyBlocked("bound function no longer exists")
        try:
            fn, ver = await execution_service.resolve_published_version_for_function(
                db, at.function_id, pinned_version=at.function_version
            )
        except ValueError as e:
            raise ApplyBlocked(str(e)) from e
        resp = await execution_service.execute_action_and_audit(
            db,
            at,
            fn,
            ver,
            input_payload=params,
            object_id=object_id,
            caller_user_id=actor_sub,
            caller_token=caller_token or "",
            caller_name=actor_name,
        )
    else:
        raise ApplyBlocked(f"unsupported action rule type {at.rule_type}")
    if resp.status != "ok":
        raise ApplyBlocked(resp.error or "action execution failed")
    created_ids = ((resp.applied or {}).get("created_ids")) or []
    result_object_id = created_ids[0] if created_ids else object_id
    return resp.log_id, result_object_id


async def _apply_candidate(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    cand: KnowledgeExtractorCandidate,
    *,
    actor_sub: str | None,
    actor_name: str | None,
    caller_token: str | None,
) -> None:
    if cand.kind == "object":
        object_id = await _apply_object(db, run, cand)
        cand.result_object_id = object_id
        await write_source(
            db,
            run=run,
            candidate=cand,
            target_kind="object",
            target_type_id=cand.type_id,
            target_id=object_id,
            actor_sub=actor_sub,
        )
    elif cand.kind == "link":
        link_id = await _apply_link(db, run, cand)
        cand.result_object_id = link_id
        await write_source(
            db,
            run=run,
            candidate=cand,
            target_kind="link",
            target_type_id=cand.type_id,
            target_id=link_id,
            actor_sub=actor_sub,
        )
    elif cand.kind == "action":
        log_id, result_object_id = await _apply_action(
            db,
            run,
            cand,
            actor_sub=actor_sub,
            actor_name=actor_name,
            caller_token=caller_token,
        )
        cand.action_log_id = log_id
        cand.result_object_id = result_object_id
        if result_object_id and not (cand.action_target or {}).get("kind") == "existing":
            at = await db.get(OntologyActionType, cand.type_id)
            await write_source(
                db,
                run=run,
                candidate=cand,
                target_kind="object",
                target_type_id=at.object_type_id if at else cand.type_id,
                target_id=result_object_id,
                actor_sub=actor_sub,
            )
    else:
        raise ApplyBlocked(f"unknown candidate kind {cand.kind}")


async def _accepted_ids(db: AsyncSession, run_id: str) -> list[str]:
    return list(
        (
            await db.execute(
                select(KnowledgeExtractorCandidate.id)
                .where(
                    KnowledgeExtractorCandidate.run_id == run_id,
                    KnowledgeExtractorCandidate.status == "accepted",
                )
                .order_by(KnowledgeExtractorCandidate.created_at, KnowledgeExtractorCandidate.id)
            )
        ).scalars().all()
    )


async def apply_run(
    db: AsyncSession,
    run: KnowledgeExtractorRun,
    *,
    actor_sub: str | None,
    actor_name: str | None,
    actor_via: str | None,
    caller: Caller | None = None,
    caller_token: str | None = None,
) -> dict[str, Any]:
    if run.status not in ("ready", "partially_applied", "applied"):
        raise ApplyBlocked(f"run status is {run.status}; only a ready run can be applied")
    run_id = run.id
    cand_ids = await _accepted_ids(db, run_id)
    if not cand_ids:
        raise ApplyBlocked("no accepted candidates to apply")
    ordered = await ordered_candidates(db, run_id, cand_ids, APPLY_ORDER)

    applied: list[str] = []
    failed: list[dict[str, Any]] = []
    skipped: list[str] = []
    actor = actor_entry(actor_sub, actor_name, actor_via)

    for cand in ordered:
        cand_id = cand.id
        try:
            blocked = await type_write_blocked(db, caller, cand.kind, cand.type_id)
            if blocked:
                raise ApplyBlocked(blocked)
            fresh = await fresh_checks(db, run, cand)
            blocking = has_blocking_issue(fresh)
            if blocking and not (cand.decision or {}).get("override"):
                raise ApplyBlocked(
                    "; ".join(f"{c['rule']}: {c.get('message') or 'failed'}" for c in blocking)
                )
            if any(c.get("rule") == "no_change" and not c.get("ok") for c in fresh):
                cand.checks = fresh
                cand.status = "skipped"
                append_history(
                    cand,
                    {"at": now().isoformat(), "actor": actor, "action": "skip", "reason": "no change"},
                )
                await db.commit()
                skipped.append(cand_id)
                continue
            await _apply_candidate(
                db,
                run,
                cand,
                actor_sub=actor_sub,
                actor_name=actor_name,
                caller_token=caller_token,
            )
            cand.checks = fresh
            cand.status = "applied"
            cand.apply_error = None
            cand.applied_at = now()
            cand.applied_by = actor_sub
            append_history(cand, {"at": now().isoformat(), "actor": actor, "action": "apply"})
            await db.commit()
            applied.append(cand_id)
        except Exception as exc:  # noqa: BLE001 - isolate one candidate's failure
            await db.rollback()
            cand = await db.get(KnowledgeExtractorCandidate, cand_id)
            run = await db.get(KnowledgeExtractorRun, run_id)
            if cand is not None:
                cand.apply_error = f"{type(exc).__name__}: {exc}"[:1000]
                await db.commit()
            failed.append({"candidate_id": cand_id, "error": f"{type(exc).__name__}: {exc}"[:1000]})

    run = await db.get(KnowledgeExtractorRun, run_id)
    if run is not None:
        if applied:
            run.status = "partially_applied" if failed else "applied"
            run.applied_at = now()
            run.applied_by = actor_sub
        await db.commit()
    return {
        "status": run.status if run else "unknown",
        "applied": applied,
        "failed": failed,
        "skipped": skipped,
    }


