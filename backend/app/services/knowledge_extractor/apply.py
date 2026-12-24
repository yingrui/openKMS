"""Apply accepted candidates to the ontology, and revert them.

Objects and links go through the existing write services (and their same-request Neo4j sync); actions go through the
existing Action execution service (`ontology_action_log` included). Every candidate is its own transaction so one
failure never undoes the rest.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import delete as sa_delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.knowledge_extractor import (
    KnowledgeExtractorCandidate,
    KnowledgeExtractorRun,
    KnowledgeExtractorRunItem,
    KnowledgeExtractorSource,
)
from app.models.link_instance import LinkInstance
from app.models.link_type import LinkType
from app.models.object_instance import ObjectInstance
from app.models.object_type import ObjectType
from app.models.ontology_function import OntologyActionLog, OntologyActionType, OntologyFunction
from app.services.knowledge_extractor.checks import (
    CheckContext,
    evaluate_candidate,
    has_blocking_issue,
)
from app.services.identity.acl.caller import Caller
from app.services.identity.acl.resource_acl_constants import PERM_WRITE, RT_LINK_TYPE, RT_OBJECT_TYPE
from app.services.identity.acl.resource_guard import resource_allowed
from app.services.knowledge_extractor.extraction import load_type_context
from app.services.ontology_manager.edit_apply_service import apply_edit_batch_to_objects
from app.services.ontology_manager.object_neo4j_store import (
    fetch_object_from_neo4j,
    sync_edit_apply_result_to_neo4j,
    sync_link_instances_to_neo4j,
    sync_queue_ids_to_neo4j,
)


class ApplyBlocked(ValueError):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _actor(sub: str | None, name: str | None, via: str | None) -> dict[str, Any]:
    return {"user_id": sub, "name": name, "via": via}


def _append_history(candidate: KnowledgeExtractorCandidate, entry: dict[str, Any]) -> None:
    history = list(candidate.history or [])
    history.append(entry)
    candidate.history = history


async def _load_props(db: AsyncSession, ot: ObjectType, object_id: str) -> dict[str, Any] | None:
    props = await fetch_object_from_neo4j(db, ot, object_id)
    if props is not None:
        return dict(props)
    row = await db.get(ObjectInstance, object_id)
    if row and row.object_type_id == ot.id:
        return dict(row.data or {})
    return None


async def _write_source(
    db: AsyncSession,
    *,
    run: KnowledgeExtractorRun,
    candidate: KnowledgeExtractorCandidate,
    target_kind: str,
    target_type_id: str,
    target_id: str,
    actor_sub: str | None,
) -> None:
    if not candidate.run_item_id:
        return
    item = await db.get(KnowledgeExtractorRunItem, candidate.run_item_id)
    if not item:
        return
    evidence = candidate.evidence or {}
    db.add(
        KnowledgeExtractorSource(
            id=uuid.uuid4().hex,
            run_id=run.id,
            candidate_id=candidate.id,
            target_kind=target_kind,
            target_type_id=target_type_id,
            target_id=target_id,
            source_kind=item.source_kind,
            source_id=item.source_id,
            quote=evidence.get("quote"),
            created_by=actor_sub,
        )
    )


async def _extend_context_from_candidates(
    db: AsyncSession, type_ctx: Any, run_candidates: list[KnowledgeExtractorCandidate]
) -> None:
    """A manual candidate (or a later mapping edit) may name a type the mapping snapshot never loaded."""
    from app.services.knowledge_extractor.mapping import action_param_schema

    for row in run_candidates:
        if row.kind == "object" and row.type_id not in type_ctx.object_types:
            ot = await db.get(ObjectType, row.type_id)
            if ot:
                type_ctx.object_types[ot.id] = ot
        elif row.kind == "link" and row.type_id not in type_ctx.link_types:
            lt = await db.get(LinkType, row.type_id)
            if lt:
                type_ctx.link_types[lt.id] = lt
                for ot_id in (lt.source_object_type_id, lt.target_object_type_id):
                    if ot_id not in type_ctx.object_types:
                        ot = await db.get(ObjectType, ot_id)
                        if ot:
                            type_ctx.object_types[ot.id] = ot
        elif row.kind == "action" and row.type_id not in type_ctx.actions:
            at = await db.get(OntologyActionType, row.type_id)
            if at:
                type_ctx.actions[at.id] = at
                ot = type_ctx.object_types.get(at.object_type_id) or await db.get(
                    ObjectType, at.object_type_id
                )
                if ot:
                    type_ctx.object_types[ot.id] = ot
                    type_ctx.action_schemas[at.id] = action_param_schema(at, ot, None)


async def fresh_checks(
    db: AsyncSession, run: KnowledgeExtractorRun, candidate: KnowledgeExtractorCandidate
) -> list[dict[str, Any]]:
    mapping = run.mapping_snapshot or {}
    type_ctx = await load_type_context(db, mapping)
    run_candidates = (
        await db.execute(
            select(KnowledgeExtractorCandidate).where(KnowledgeExtractorCandidate.run_id == run.id)
        )
    ).scalars().all()
    await _extend_context_from_candidates(db, type_ctx, run_candidates)
    ctx = CheckContext(
        db=db,
        object_types=type_ctx.object_types,
        link_types=type_ctx.link_types,
        actions=type_ctx.actions,
        action_schemas=type_ctx.action_schemas,
        mapping=mapping,
        run_candidates={
            row.id: {"kind": row.kind, "type_id": row.type_id, "status": row.status}
            for row in run_candidates
        },
    )
    return await evaluate_candidate(candidate, ctx)


async def _apply_object(
    db: AsyncSession, run: KnowledgeExtractorRun, cand: KnowledgeExtractorCandidate
) -> str:
    """Returns the resolved/created object id."""
    ot = await db.get(ObjectType, cand.type_id)
    if not ot:
        raise ApplyBlocked("object type no longer exists")
    props = dict((cand.data or {}).get("properties") or {})
    if cand.resolved_object_id:
        if await _load_props(db, ot, cand.resolved_object_id) is None:
            raise ApplyBlocked(f"matched object {cand.resolved_object_id} is gone")
        return cand.resolved_object_id
    if cand.key_value and await _load_props(db, ot, cand.key_value) is not None:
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
    except Exception as e:  # Neo4j sync failure: nothing was readable
        raise ApplyBlocked(f"graph sync failed: {e}") from e
    return object_id


async def _resolve_endpoint_ref(
    db: AsyncSession, ref: dict[str, Any] | None
) -> str:
    if not isinstance(ref, dict):
        raise ApplyBlocked("endpoint is unresolved")
    if ref.get("kind") == "existing":
        object_id = str(ref.get("object_id") or "").strip()
        if not object_id:
            raise ApplyBlocked("endpoint has no object id")
        return object_id
    if ref.get("kind") == "candidate":
        cid = str(ref.get("candidate_id") or "")
        other = await db.get(KnowledgeExtractorCandidate, cid)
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
        raise ApplyBlocked(
            f"source object {source_id} is not in the ontology graph yet"
        )
    if await fetch_object_from_neo4j(db, target_type, target_id) is None:
        raise ApplyBlocked(
            f"target object {target_id} is not in the ontology graph yet"
        )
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
            db,
            lt,
            source_type,
            target_type,
            upsert=[(source_id, target_id)],
            delete=[],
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
        current = await _load_props(db, ot, object_id)
        if current is None:
            raise ApplyBlocked(f"target object {object_id} is not in the ontology")
        before = cand.before_values or {}
        changed = [
            k for k in params if k in before and str(current.get(k)) != str(before.get(k))
        ]
        if changed:
            raise ApplyBlocked(
                "target changed since the run: " + ", ".join(sorted(changed))
            )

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
        fn = await db.get(OntologyFunction, at.function_id)
        if not fn:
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


async def _type_write_blocked(
    db: AsyncSession, caller: Caller | None, kind: str, type_id: str
) -> str | None:
    if caller is None:
        return None
    if kind == "object":
        allowed = await resource_allowed(db, caller, RT_OBJECT_TYPE, type_id, PERM_WRITE)
        return None if allowed else f"no write access on object type {type_id}"
    if kind == "link":
        allowed = await resource_allowed(db, caller, RT_LINK_TYPE, type_id, PERM_WRITE)
        return None if allowed else f"no write access on link type {type_id}"
    if kind == "action":
        at = await db.get(OntologyActionType, type_id)
        if at is None:
            return "action type no longer exists"
        allowed = await resource_allowed(db, caller, RT_OBJECT_TYPE, at.object_type_id, PERM_WRITE)
        return None if allowed else f"no write access on object type {at.object_type_id}"
    return None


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
    cand_ids = (
        await db.execute(
            select(KnowledgeExtractorCandidate.id)
            .where(
                KnowledgeExtractorCandidate.run_id == run.id,
                KnowledgeExtractorCandidate.status == "accepted",
            )
            .order_by(KnowledgeExtractorCandidate.created_at, KnowledgeExtractorCandidate.id)
        )
    ).scalars().all()
    if not cand_ids:
        raise ApplyBlocked("no accepted candidates to apply")
    order = {"object": 0, "action": 1, "link": 2}
    rows = (
        await db.execute(
            select(KnowledgeExtractorCandidate)
            .where(KnowledgeExtractorCandidate.id.in_(list(cand_ids)))
            .order_by(KnowledgeExtractorCandidate.created_at)
        )
    ).scalars().all()
    ordered = sorted(rows, key=lambda r: (order.get(r.kind, 9), r.created_at.isoformat(), r.id))

    applied: list[str] = []
    failed: list[dict[str, Any]] = []
    skipped: list[str] = []
    actor = _actor(actor_sub, actor_name, actor_via)

    for cand in ordered:
        cand_id = cand.id
        try:
            blocked = await _type_write_blocked(db, caller, cand.kind, cand.type_id)
            if blocked:
                raise ApplyBlocked(blocked)
            fresh = await fresh_checks(db, run, cand)
            blocking = has_blocking_issue(fresh)
            decision = cand.decision or {}
            if blocking and not decision.get("override"):
                raise ApplyBlocked(
                    "; ".join(f"{c['rule']}: {c.get('message') or 'failed'}" for c in blocking)
                )
            if any(c.get("rule") == "no_change" and not c.get("ok") for c in fresh):
                cand.checks = fresh
                cand.status = "skipped"
                _append_history(
                    cand,
                    {
                        "at": _now().isoformat(),
                        "actor": actor,
                        "action": "skip",
                        "reason": "no change",
                    },
                )
                await db.commit()
                skipped.append(cand_id)
                continue

            if cand.kind == "object":
                object_id = await _apply_object(db, run, cand)
                cand.result_object_id = object_id
                await _write_source(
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
                await _write_source(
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
                    await _write_source(
                        db,
                        run=run,
                        candidate=cand,
                        target_kind="object",
                        target_type_id=(
                            (await db.get(OntologyActionType, cand.type_id)).object_type_id  # type: ignore[union-attr]
                        ),
                        target_id=result_object_id,
                        actor_sub=actor_sub,
                    )
            else:
                raise ApplyBlocked(f"unknown candidate kind {cand.kind}")

            cand.checks = fresh
            cand.status = "applied"
            cand.apply_error = None
            cand.applied_at = _now()
            cand.applied_by = actor_sub
            _append_history(
                cand,
                {"at": _now().isoformat(), "actor": actor, "action": "apply"},
            )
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
            run.applied_at = _now()
            run.applied_by = actor_sub
        await db.commit()
    return {
        "status": run.status if run else "unknown",
        "applied": applied,
        "failed": failed,
        "skipped": skipped,
    }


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
    rows = (
        await db.execute(
            select(KnowledgeExtractorCandidate).where(
                KnowledgeExtractorCandidate.run_id == run.id,
                KnowledgeExtractorCandidate.status == "applied",
            )
        )
    ).scalars().all()
    order = {"link": 0, "action": 1, "object": 2}
    ordered = sorted(rows, key=lambda r: (order.get(r.kind, 9), r.created_at.isoformat(), r.id))

    reverted: list[str] = []
    skipped: list[dict[str, Any]] = []
    not_revertible: list[dict[str, Any]] = []
    actor = _actor(actor_sub, actor_name, actor_via)

    for cand in ordered:
        cid = cand.id
        try:
            note: str | None = None
            blocked = await _type_write_blocked(db, caller, cand.kind, cand.type_id)
            if blocked:
                raise ApplyBlocked(blocked)
            if cand.kind == "link":
                link = await db.get(LinkInstance, cand.result_object_id or "")
                if not link:
                    note = "link no longer exists"
                else:
                    lt = await db.get(LinkType, cand.type_id)
                    source_type = await db.get(ObjectType, lt.source_object_type_id) if lt else None
                    target_type = await db.get(ObjectType, lt.target_object_type_id) if lt else None
                    endpoints = (link.source_object_id, link.target_object_id)
                    await db.delete(link)
                    await db.flush()
                    if lt and source_type and target_type:
                        await sync_link_instances_to_neo4j(
                            db, lt, source_type, target_type, upsert=[], delete=[endpoints]
                        )
                    await db.execute(
                        sa_delete(KnowledgeExtractorSource).where(
                            KnowledgeExtractorSource.candidate_id == cand.id
                        )
                    )
            elif cand.kind == "object":
                if cand.resolved_object_id or not cand.result_object_id:
                    # matched an existing object (or never created one): only remove the source rows we added
                    await db.execute(
                        sa_delete(KnowledgeExtractorSource).where(
                            KnowledgeExtractorSource.candidate_id == cand.id
                        )
                    )
                else:
                    row = await db.get(ObjectInstance, cand.result_object_id)
                    if not row:
                        note = "object no longer exists"
                    elif cand.applied_at and row.updated_at and row.updated_at > cand.applied_at:
                        note = "object was modified after this run"
                    else:
                        ot = await db.get(ObjectType, row.object_type_id)
                        await db.execute(
                            sa_delete(LinkInstance).where(
                                (LinkInstance.source_object_id == row.id)
                                | (LinkInstance.target_object_id == row.id)
                            )
                        )
                        await db.delete(row)
                        await db.flush()
                        if ot:
                            await sync_queue_ids_to_neo4j(db, ot, upsert_ids=[], delete_ids=[row.id])
                        await db.execute(
                            sa_delete(KnowledgeExtractorSource).where(
                                KnowledgeExtractorSource.candidate_id == cand.id
                            )
                        )
            elif cand.kind == "action":
                at = await db.get(OntologyActionType, cand.type_id)
                if at is None:
                    note = "action type no longer exists"
                elif at.rule_type in ("object_create", "object_modify"):
                    if at.rule_type == "object_create":
                        row = await db.get(ObjectInstance, cand.result_object_id or "")
                        if not row:
                            note = "created object no longer exists"
                        elif cand.applied_at and row.updated_at and row.updated_at > cand.applied_at:
                            note = "object was modified after this run"
                        else:
                            ot = await db.get(ObjectType, row.object_type_id)
                            await db.delete(row)
                            await db.flush()
                            if ot:
                                await sync_queue_ids_to_neo4j(
                                    db, ot, upsert_ids=[], delete_ids=[row.id]
                                )
                            await db.execute(
                                sa_delete(KnowledgeExtractorSource).where(
                                    KnowledgeExtractorSource.candidate_id == cand.id
                                )
                            )
                    else:
                        ot = await db.get(ObjectType, at.object_type_id)
                        target_id = ((cand.action_target or {}).get("object_id")) or None
                        before = cand.before_values or {}
                        params = dict((cand.data or {}).get("params") or {})
                        current = await _load_props(db, ot, target_id) if (ot and target_id) else None
                        if not ot or not current:
                            note = "target object no longer exists"
                        else:
                            changed = [
                                k
                                for k in params
                                if k in before and str(current.get(k)) != str(params.get(k))
                            ]
                            if changed:
                                note = "target was changed after apply: " + ", ".join(sorted(changed))
                            else:
                                restore = {k: before[k] for k in params if k in before}
                                if not restore:
                                    note = "no previous values recorded"
                                else:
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
                                        note = "; ".join(result.errors)
                                    else:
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
                else:
                    not_revertible.append(
                        {"candidate_id": cand.id, "reason": "function/webhook actions are not auto-reverted"}
                    )
                    continue

            if note:
                skipped.append({"candidate_id": cand.id, "reason": note})
                cand.revert_note = note
                await db.commit()
                continue
            cand.status = "reverted"
            cand.reverted_at = _now()
            cand.reverted_by = actor_sub
            cand.revert_note = None
            _append_history(cand, {"at": _now().isoformat(), "actor": actor, "action": "revert"})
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
            run.reverted_at = _now()
            run.reverted_by = actor_sub
            run.status = (
                "reverted" if not skipped and not not_revertible else "partially_reverted"
            )
        else:
            run.status = "partially_reverted"
        await db.commit()
    return {
        "status": run.status if run else "unknown",
        "reverted": reverted,
        "skipped": skipped,
        "not_revertible": not_revertible,
    }
