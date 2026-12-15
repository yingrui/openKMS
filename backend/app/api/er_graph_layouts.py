"""ER diagram arrangement API — one shared layout per scope (`catalog`, `dataset:<id>`, `model:<id>`).

Reads: `data:read`, writes: `data:write`, the same keys the pages that draw these diagrams need. The
arrangement is the same for every reader: it describes the picture, not the person looking at it.
"""

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_auth, require_permission
from app.database import get_db
from app.models.er_graph_layout import ErGraphLayout
from app.schemas.er_graph_layout import ErGraphLayoutResponse, ErGraphLayoutUpdate
from app.services.identity.actor import display_name, subject
from app.services.identity.permissions.permission_catalog import PERM_DATA_READ, PERM_DATA_WRITE

router = APIRouter(
    prefix="/er-graph-layouts",
    tags=["er-graph-layouts"],
    dependencies=[Depends(require_auth)],
)


def _response(row: ErGraphLayout | None, scope: str) -> ErGraphLayoutResponse:
    """A scope nobody has arranged yet answers with the empty arrangement, not a 404."""
    if row is None:
        return ErGraphLayoutResponse(scope=scope, positions={}, collapsed=[])
    return ErGraphLayoutResponse(
        scope=row.scope,
        positions=row.positions or {},
        collapsed=row.collapsed or [],
    )


@router.get(
    "",
    response_model=ErGraphLayoutResponse,
    dependencies=[Depends(require_permission(PERM_DATA_READ))],
)
async def get_er_graph_layout(scope: str, db: AsyncSession = Depends(get_db)):
    """The saved arrangement for one scope; empty when nobody has dragged a box yet."""
    row = (
        await db.execute(select(ErGraphLayout).where(ErGraphLayout.scope == scope))
    ).scalar_one_or_none()
    return _response(row, scope)


@router.put(
    "",
    response_model=ErGraphLayoutResponse,
    dependencies=[Depends(require_permission(PERM_DATA_WRITE))],
)
async def put_er_graph_layout(
    body: ErGraphLayoutUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Store the arrangement, replacing what was there. Last writer wins — this is a picture, not a merge."""
    row = (
        await db.execute(select(ErGraphLayout).where(ErGraphLayout.scope == body.scope))
    ).scalar_one_or_none()
    if row is None:
        row = ErGraphLayout(scope=body.scope, positions={}, collapsed=[])
        db.add(row)
    row.positions = body.positions
    row.collapsed = body.collapsed
    payload = getattr(request.state, "openkms_jwt_payload", None) or {}
    row.updated_by = subject(payload)
    row.updated_by_name = display_name(payload)
    await db.commit()
    await db.refresh(row)
    return _response(row, body.scope)
