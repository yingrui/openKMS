"""Knowledge Extractor: provenance/source queries."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_permission
from app.database import get_db
from app.schemas.knowledge_extractor import SourceResponse
from app.services.identity.acl.caller import Caller
from app.services.identity.permissions.permission_catalog import PERM_KNOWLEDGE_EXTRACTOR_READ
from app.services.knowledge_extractor.sources import list_sources, readable_sources

router = APIRouter(tags=["knowledge-extractor"])


@router.get(
    "/sources",
    response_model=list[SourceResponse],
    dependencies=[Depends(require_permission(PERM_KNOWLEDGE_EXTRACTOR_READ))],
)
async def list_sources_route(
    request: Request,
    target_kind: str = Query(..., pattern="^(object|link)$"),
    target_type_id: str = Query(...),
    target_id: str = Query(...),
    db: AsyncSession = Depends(get_db),
):
    rows = await list_sources(
        db,
        target_kind=target_kind,
        target_type_id=target_type_id,
        target_id=target_id,
    )
    caller = Caller.from_request(request)
    allowed = await readable_sources(
        db, caller, [(row.source_kind, row.source_id) for row in rows]
    )
    visible = [row for row in rows if (row.source_kind, row.source_id) in allowed]
    return [SourceResponse.model_validate(row, from_attributes=True) for row in visible]
