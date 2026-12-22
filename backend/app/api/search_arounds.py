"""Saved Search Arounds: the panel's chain of steps stored as a reusable resource.

Vertex keeps a Search Around as a resource so the same walk runs again from another object of the same type and
shows up in the picker for those objects. Reads: `ontology:read`; writes: `ontology:write`. A saved chain holds link
types and `f=` filters only — no objects and no data — so sharing one never widens what a reader may see.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_any_permission
from app.database import get_db
from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.models.search_around import SearchAround
from app.services.identity.actor import display_name, subject
from app.services.identity.permissions.permission_catalog import PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE

MAX_STEPS = 4

router = APIRouter(
    prefix="/search-arounds",
    tags=["search-arounds"],
    dependencies=[Depends(require_any_permission(PERM_ONTOLOGY_READ, PERM_ONTOLOGY_WRITE))],
)


class SearchAroundStep(BaseModel):
    link_type_id: str
    direction: str = "out"
    filters: list[str] = []
    object_ids: list[str] = []


class SearchAroundWrite(BaseModel):
    name: str = Field(min_length=1, max_length=256)
    object_type_id: str
    steps: list[SearchAroundStep] = Field(min_length=1, max_length=MAX_STEPS)


class SearchAroundOut(BaseModel):
    id: str
    name: str
    object_type_id: str
    object_type_name: str | None = None
    steps: list[SearchAroundStep]
    owner_sub: str | None = None
    owner_name: str | None = None
    mine: bool = False
    created_at: str | None = None
    updated_at: str | None = None


def validate_chain(
    start_type_id: str,
    steps: list[SearchAroundStep],
    types: dict[str, ObjectType],
    links: dict[str, LinkType],
) -> list[SearchAroundStep]:
    """Check the chain lines up: each step's link must touch the type the previous step reached, in its direction."""
    if not steps:
        raise ValueError("A Search Around needs at least one step")
    if len(steps) > MAX_STEPS:
        raise ValueError(f"A Search Around takes at most {MAX_STEPS} steps")
    current = start_type_id
    for index, step in enumerate(steps, start=1):
        if step.direction not in ("out", "in"):
            raise ValueError("direction must be 'out' or 'in'")
        link = links.get(step.link_type_id)
        if link is None:
            raise ValueError(f"step {index}: link type not found")
        if step.direction == "out":
            if link.source_object_type_id != current:
                raise ValueError(f"step {index}: this relation does not start from the current type")
            nxt = link.target_object_type_id
        else:
            if link.target_object_type_id != current:
                raise ValueError(f"step {index}: this relation does not end at the current type")
            nxt = link.source_object_type_id
        if nxt not in types:
            raise ValueError(f"step {index}: the relation points at an unknown object type")
        current = nxt
    return steps


def _actor(request: Request) -> tuple[str | None, str | None]:
    payload = request.state.openkms_jwt_payload
    return subject(payload), display_name(payload)


def _out(row: SearchAround, *, names: dict[str, str], me: str | None) -> SearchAroundOut:
    return SearchAroundOut(
        id=row.id,
        name=row.name,
        object_type_id=row.object_type_id,
        object_type_name=names.get(row.object_type_id),
        steps=[SearchAroundStep(**step) for step in (row.steps or [])],
        owner_sub=row.owner_sub,
        owner_name=row.owner_name,
        mine=bool(me) and row.owner_sub == me,
        created_at=row.created_at.isoformat() if row.created_at else None,
        updated_at=row.updated_at.isoformat() if row.updated_at else None,
    )


async def _type_names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(ids)))).scalars().all()
    return {row.id: row.name for row in rows}


@router.get("", response_model=list[SearchAroundOut])
async def list_search_arounds(
    request: Request,
    object_type_id: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Saved Search Arounds — for one start type when asked (the panel's picker), all of them otherwise."""
    me, _ = _actor(request)
    query = select(SearchAround)
    if object_type_id:
        query = query.where(SearchAround.object_type_id == object_type_id)
    rows = (await db.execute(query.order_by(SearchAround.name, SearchAround.id))).scalars().all()
    names = await _type_names(db, {row.object_type_id for row in rows})
    return [_out(row, names=names, me=me) for row in rows]


@router.post("", response_model=SearchAroundOut, status_code=201)
async def create_search_around(
    request: Request,
    body: SearchAroundWrite,
    db: AsyncSession = Depends(get_db),
):
    """Save a chain of steps as a reusable Search Around for its start type."""
    me, name_of_actor = _actor(request)
    types = {
        row.id: row for row in (await db.execute(select(ObjectType))).scalars().all()
    }
    if body.object_type_id not in types:
        raise HTTPException(status_code=404, detail="Object type not found")
    links = {
        row.id: row for row in (await db.execute(select(LinkType))).scalars().all()
    }
    try:
        validate_chain(body.object_type_id, body.steps, types, links)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    row = SearchAround(
        name=body.name.strip(),
        object_type_id=body.object_type_id,
        steps=[step.model_dump() for step in body.steps],
        owner_sub=me,
        owner_name=name_of_actor,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    names = {body.object_type_id: types[body.object_type_id].name}
    return _out(row, names=names, me=me)


@router.delete("/{search_around_id}", status_code=204)
async def delete_search_around(
    search_around_id: str, request: Request, db: AsyncSession = Depends(get_db)
):
    me, _ = _actor(request)
    row = await db.get(SearchAround, search_around_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Search Around not found")
    if row.owner_sub and row.owner_sub != me:
        raise HTTPException(status_code=403, detail="Only the owner can delete a saved Search Around")
    await db.delete(row)
    await db.commit()
