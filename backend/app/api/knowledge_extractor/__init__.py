"""Knowledge Extractor API (prefix `/api/knowledge-extractor`)."""

from fastapi import APIRouter, Depends

from app.api.auth import require_auth
from app.api.knowledge_extractor import candidates, profiles, runs, sources

router = APIRouter(
    prefix="/knowledge-extractor",
    tags=["knowledge-extractor"],
    dependencies=[Depends(require_auth)],
)
router.include_router(profiles.router)
router.include_router(runs.router)
router.include_router(candidates.router)
router.include_router(sources.router)
