"""The API surface for ontology rules.

Reads: `ontology:read`. Writes (including evaluate/preview): `ontology:write` — evaluation writes
derived values onto instances, so it is a write even when the rule itself did not change.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_any_permission
from app.database import get_db
from app.models.object_type import ObjectType
from app.models.ontology_rule import OntologyRule
from app.schemas.ontology_rules import (
    EvaluateReport,
    OntologyRuleCreate,
    OntologyRuleListResponse,
    OntologyRuleResponse,
    OntologyRuleUpdate,
    PreviewChange,
    RuleHit,
)
from app.services.identity.actor import display_name
from app.services.identity.permissions.permission_catalog import PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE
from app.services.ontology_rules.condition import ConditionError, compile_condition
from app.services.ontology_rules.declaration import (
    DeclarationError,
    drop_derived_property,
    sync_derived_declaration,
)
from app.services.ontology_rules.evaluate import (
    RuleError,
    _links_for_scope,
    clear_rule_values,
    evaluate_rule,
    match_objects,
    preview_rule,
)

router = APIRouter(prefix="/ontology-rules", tags=["ontology-rules"], dependencies=[Depends(require_any_permission(PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE))])

_write = Depends(require_any_permission(PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE))


def _actor(request: Request) -> str | None:
    """Who owns the rule by default: the display name the rest of the app records (`actor.py`)."""
    payload = getattr(request.state, "openkms_jwt_payload", None)
    return display_name(payload)


async def _get_rule(db: AsyncSession, rule_id: str) -> OntologyRule:
    rule = await db.get(OntologyRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Rule not found")
    return rule


def _to_response(rule: OntologyRule, type_name: str | None) -> OntologyRuleResponse:
    return OntologyRuleResponse(
        id=rule.id,
        name=rule.name,
        description=rule.description,
        scope_type_id=rule.scope_type_id,
        scope_type_name=type_name,
        condition=rule.condition,
        product=rule.product,
        target_property=rule.target_property,
        outcomes=rule.outcomes,
        owner=rule.owner,
        version=rule.version,
        status=rule.status,
        effective_from=rule.effective_from,
        last_run_at=rule.last_run_at,
        hit_count=rule.hit_count,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


async def _type_names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(ids)))).scalars()
    return {t.id: t.name for t in rows}


async def _validate_condition(
    db: AsyncSession, scope_type_id: str, condition: dict[str, Any], what: str = "condition"
) -> None:
    """Compile before storing: a rule that cannot run should not be saved as if it can."""
    scope = await db.get(ObjectType, scope_type_id)
    if scope is None:
        raise HTTPException(status_code=422, detail="scope_type_id does not name an object type")
    links = await _links_for_scope(db, scope)
    try:
        compile_condition(condition, links)
    except ConditionError as exc:
        raise HTTPException(status_code=422, detail=f"{what}: {exc}") from exc


@router.get("", response_model=OntologyRuleListResponse)
async def list_rules(
    db: AsyncSession = Depends(get_db),
    scope_type_id: str | None = Query(default=None),
    owner: str | None = Query(default=None),
    status: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> OntologyRuleListResponse:
    stmt = select(OntologyRule).order_by(OntologyRule.name)
    if scope_type_id:
        stmt = stmt.where(OntologyRule.scope_type_id == scope_type_id)
    if owner:
        stmt = stmt.where(OntologyRule.owner == owner)
    if status:
        stmt = stmt.where(OntologyRule.status == status)
    if q:
        pattern = f"%{q}%"
        stmt = stmt.where(OntologyRule.name.ilike(pattern) | OntologyRule.description.ilike(pattern))
    rules = (await db.execute(stmt)).scalars().all()
    names = await _type_names(db, {r.scope_type_id for r in rules})
    items = [_to_response(r, names.get(r.scope_type_id)) for r in rules]
    return OntologyRuleListResponse(items=items, total=len(items))


@router.post("", response_model=OntologyRuleResponse, dependencies=[_write])
async def create_rule(
    body: OntologyRuleCreate, request: Request, db: AsyncSession = Depends(get_db)
) -> OntologyRuleResponse:
    outcomes = [outcome.model_dump() for outcome in (body.outcomes or [])]
    if body.product == "derive_property":
        if not body.target_property or not outcomes:
            raise HTTPException(
                status_code=422, detail="a derive_property rule needs a target property and at least one outcome"
            )
        if body.condition is not None:
            raise HTTPException(
                status_code=422, detail="a derive_property rule carries outcomes; `condition` belongs to a filter rule"
            )
        for index, outcome in enumerate(outcomes):
            await _validate_condition(db, body.scope_type_id, outcome["when"], what=f"outcome {index + 1}")
    else:
        if outcomes:
            raise HTTPException(status_code=422, detail="only a derive_property rule carries outcomes")
        if body.target_property:
            raise HTTPException(
                status_code=422, detail="a filter rule names a condition; it does not write a property"
            )
        if body.condition is None:
            raise HTTPException(status_code=422, detail="a filter rule needs a condition")
        await _validate_condition(db, body.scope_type_id, body.condition)
    scope = await db.get(ObjectType, body.scope_type_id)
    if scope is None:
        raise HTTPException(status_code=422, detail="scope_type_id does not name an object type")
    if body.product == "derive_property" and body.target_property:
        try:
            await sync_derived_declaration(
                db, scope, target_property=body.target_property, rule_name=body.name
            )
        except DeclarationError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
    rule = OntologyRule(
        id=f"rule-{uuid.uuid4().hex[:12]}",
        name=body.name,
        description=body.description,
        scope_type_id=body.scope_type_id,
        condition=body.condition,
        product=body.product,
        target_property=body.target_property,
        outcomes=outcomes or None,
        owner=body.owner or _actor(request),
        version=1,
        status="active",
        effective_from=body.effective_from,
    )
    db.add(rule)
    try:
        await db.commit()
    except Exception as exc:  # unique (scope, target_property) — two rules cannot write one property
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="another rule already writes that property on this type",
        ) from exc
    await db.refresh(rule)
    names = await _type_names(db, {rule.scope_type_id})
    return _to_response(rule, names.get(rule.scope_type_id))


@router.get("/{rule_id}", response_model=OntologyRuleResponse)
async def get_rule(rule_id: str, db: AsyncSession = Depends(get_db)) -> OntologyRuleResponse:
    rule = await _get_rule(db, rule_id)
    names = await _type_names(db, {rule.scope_type_id})
    return _to_response(rule, names.get(rule.scope_type_id))


@router.patch("/{rule_id}", response_model=OntologyRuleResponse, dependencies=[_write])
async def update_rule(
    rule_id: str, body: OntologyRuleUpdate, db: AsyncSession = Depends(get_db)
) -> OntologyRuleResponse:
    rule = await _get_rule(db, rule_id)
    if body.condition is not None:
        await _validate_condition(db, rule.scope_type_id, body.condition)
    if body.outcomes is not None:
        for index, outcome in enumerate(body.outcomes):
            await _validate_condition(db, rule.scope_type_id, outcome.when, what=f"outcome {index + 1}")
    previous_property = rule.target_property
    payload = body.model_dump(exclude_unset=True)
    if "outcomes" in payload and payload["outcomes"] is not None:
        payload["outcomes"] = [outcome.model_dump() if hasattr(outcome, "model_dump") else outcome for outcome in body.outcomes or []]
    for key, value in payload.items():
        setattr(rule, key, value)
    if rule.product == "derive_property" and rule.target_property:
        scope = await db.get(ObjectType, rule.scope_type_id)
        if scope is not None:
            try:
                await sync_derived_declaration(
                    db,
                    scope,
                    target_property=rule.target_property,
                    rule_name=rule.name,
                    previous_property=previous_property,
                )
            except DeclarationError as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
    # An edit is a new version: "which version decided this" has to keep working after a change.
    rule.version = (rule.version or 1) + 1
    try:
        await db.commit()
    except Exception as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="another rule already writes that property on this type"
        ) from exc
    await db.refresh(rule)
    names = await _type_names(db, {rule.scope_type_id})
    return _to_response(rule, names.get(rule.scope_type_id))


@router.get("/{rule_id}/matches")
async def rule_matches(rule_id: str, limit: int = Query(default=200, ge=1, le=500), db: AsyncSession = Depends(get_db)) -> dict:
    """What the rule selects right now — matched objects and the evidence behind each, for the graph view."""
    rule = await _get_rule(db, rule_id)
    try:
        return await match_objects(db, rule, limit=limit)
    except RuleError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/{rule_id}/evaluate", response_model=EvaluateReport, dependencies=[_write])
async def evaluate(rule_id: str, db: AsyncSession = Depends(get_db)) -> EvaluateReport:
    rule = await _get_rule(db, rule_id)
    if rule.status != "active":
        raise HTTPException(status_code=409, detail="a retired rule is not evaluated")
    try:
        plan, skipped = await evaluate_rule(db, rule)
    except RuleError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not skipped:
        rule.last_run_at = datetime.now(timezone.utc)
        # For a derive rule `sets` is the written set; for a filter it is empty and the matched list is the answer.
        rule.hit_count = len(plan.sets) or len(plan.hits)
        await db.commit()
    matched = len(plan.hits) if rule.product == "filter" else len(plan.sets)
    return EvaluateReport(
        matched=matched,
        # The write reports what it touched; the plan only says what it meant to.
        written=plan.written if plan.written is not None else 0,
        cleared=plan.cleared if plan.cleared is not None else 0,
        hits=[RuleHit(object_id=oid, label=rule.scope_type_id, from_ids=ids) for oid, ids in plan.hits],
        skipped=skipped,
    )


@router.post("/{rule_id}/preview", response_model=PreviewChange, dependencies=[_write])
async def preview(
    rule_id: str, body: dict[str, Any], db: AsyncSession = Depends(get_db)
) -> PreviewChange:
    rule = await _get_rule(db, rule_id)
    condition = body.get("condition")
    if not isinstance(condition, dict):
        raise HTTPException(status_code=422, detail="body must carry a condition object")
    try:
        result = await preview_rule(db, rule, condition)
    except RuleError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return PreviewChange(**result)


@router.post("/{rule_id}/retire", response_model=OntologyRuleResponse, dependencies=[_write])
async def retire(rule_id: str, db: AsyncSession = Depends(get_db)) -> OntologyRuleResponse:
    rule = await _get_rule(db, rule_id)
    # Retiring stops the rule *and* its effects: a derived value nobody maintains any more is a lie.
    await clear_rule_values(db, rule)
    rule.status = "retired"
    rule.hit_count = 0
    await db.commit()
    await db.refresh(rule)
    names = await _type_names(db, {rule.scope_type_id})
    return _to_response(rule, names.get(rule.scope_type_id))


@router.delete("/{rule_id}", dependencies=[_write])
async def delete_rule(rule_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, bool]:
    rule = await _get_rule(db, rule_id)
    await clear_rule_values(db, rule)
    if rule.target_property:
        scope = await db.get(ObjectType, rule.scope_type_id)
        if scope is not None:
            drop_derived_property(scope, rule.target_property)
    await db.delete(rule)
    await db.commit()
    return {"deleted": True}
