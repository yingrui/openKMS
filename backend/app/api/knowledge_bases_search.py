"""Knowledge base semantic search and QA agent proxy routes."""

from __future__ import annotations

import json
import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import require_auth
from app.api.kb_router_deps import get_kb_scoped
from app.services.content.knowledge_bases.qa_agent_proxy import resolve_agent_url
from app.database import get_db
from app.models.knowledge_base import KnowledgeBase
from pydantic import ValidationError

from app.schemas.knowledge_base import (
    AskRequest,
    AskResponse,
    GroundingReport,
    SearchRequest,
    SearchResponse,
    SearchResult,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["knowledge-bases"])


@router.post("/{kb_id}/search", response_model=SearchResponse)
async def semantic_search(
    kb_id: str,
    body: SearchRequest,
    token: str = Depends(require_auth),
    kb: KnowledgeBase = Depends(get_kb_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Hybrid search via qa-agent (BM25 + dense + RRF + rerank), with dense-only fallback.

    Filtered requests (label/metadata/historical) skip qa-agent because the hybrid
    pipeline does not honor those filters; they go straight to the dense-only service.
    """
    from app.services.content.knowledge_bases.kb_search import search_knowledge_base
    from app.services.content.knowledge_bases.qa_agent_proxy import agent_kb_path, retrieve_agent_body

    # The knowledge base owns its retrieval settings; the request may override them for one query. `None` on both
    # leaves the deployment's own switch in charge.
    retrieval = ((kb.agent_config or {}).get("retrieval") or {}) if isinstance(kb.agent_config, dict) else {}
    rerank = body.rerank if body.rerank is not None else retrieval.get("rerank")
    rerank_model_id = body.rerank_model_id or retrieval.get("rerank_model_id")
    if not isinstance(rerank, bool):
        rerank = None
    if not isinstance(rerank_model_id, str) or not rerank_model_id.strip():
        rerank_model_id = None

    has_filters = bool(
        body.label_filters
        or body.metadata_filters
        or body.include_historical_documents
        or (body.search_type and body.search_type != "all")
    )

    if resolve_agent_url(kb) and not has_filters and not body.force_dense:
        try:
            async with httpx.AsyncClient(timeout=180.0) as client:
                resp = await client.post(
                    agent_kb_path(resolve_agent_url(kb) or "", kb_id, "retrieve"),
                    json=retrieve_agent_body(
                        kb=kb,
                        query=body.query,
                        access_token=token,
                        top_k=body.top_k,
                        rerank=rerank,
                        rerank_model_id=rerank_model_id,
                    ),
                )
                resp.raise_for_status()
                data = resp.json()
            raw_results = data.get("results", []) if isinstance(data, dict) else []
            results = [SearchResult(**s) for s in raw_results]
            return SearchResponse(results=results, query=body.query)
        except (httpx.HTTPError, ValidationError, KeyError, TypeError, ValueError) as e:
            logger.warning("Hybrid /retrieve failed, falling back to dense-only: %s", e)

    return await search_knowledge_base(
        kb_id,
        body.query,
        top_k=body.top_k,
        search_type=body.search_type,
        label_filters=body.label_filters,
        metadata_filters=body.metadata_filters,
        include_historical_documents=body.include_historical_documents,
        retrieval_mode="dense_fallback",
        db=db,
    )


@router.post("/{kb_id}/ask", response_model=AskResponse)
async def ask_question(
    kb_id: str,
    body: AskRequest,
    token: str = Depends(require_auth),
    kb: KnowledgeBase = Depends(get_kb_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Forward question to the configured QA agent service."""
    if not resolve_agent_url(kb):
        raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")

    from app.services.content.knowledge_bases.qa_agent_proxy import (
        agent_error,
        agent_kb_path,
        ask_agent_body_for_kb,
    )

    from app.services.workspace.evaluations.prompt_store import resolve_system_prompt

    prompt_text, prompt_version = await resolve_system_prompt(db, kb_id)
    url = agent_kb_path(resolve_agent_url(kb) or "", kb_id, "ask")
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                url,
                json=await ask_agent_body_for_kb(
                    db,
                    kb=kb,
                    question=body.question,
                    conversation_history=body.conversation_history,
                    access_token=token,
                    session_id=body.session_id,
                    system_prompt=prompt_text,
                    prompt_version=prompt_version,
                ),
            )
            resp.raise_for_status()
            data = resp.json()
            grounding = data.get("grounding")
            return AskResponse(
                answer=data.get("answer", ""),
                sources=[SearchResult(**s) for s in data.get("sources", [])],
                grounding=GroundingReport(**grounding) if isinstance(grounding, dict) else None,
                langfuse_trace_id=data.get("langfuse_trace_id"),
                warnings=list(data.get("warnings") or []),
                verified=bool(data.get("verified", True)),
                prompt_version=data.get("prompt_version"),
            )
    except httpx.HTTPStatusError as e:
        logger.error("Agent returned error: %s %s", e.response.status_code, e.response.text[:200])
        raise agent_error(e) from e
    except Exception as e:
        logger.error("Failed to reach agent at %s: %s", url, e)
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e


@router.get("/{kb_id}/qa-sessions/{session_id}/files")
async def list_qa_session_files(
    kb_id: str,
    session_id: str,
    kb: KnowledgeBase = Depends(get_kb_scoped),
):
    """What this conversation produced and what it was given.

    The files live with the agent (they are its workspace), so this is a proxy — and the ACL check is here, because the agent
    is not where a user's access to a knowledge base is decided.
    """
    if not resolve_agent_url(kb):
        raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")
    from app.services.content.knowledge_bases.qa_agent_proxy import agent_kb_path

    url = agent_kb_path(resolve_agent_url(kb) or "", kb_id, f"sessions/{session_id}/files")
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            return resp.json()
    except httpx.HTTPStatusError as e:
        raise HTTPException(status_code=502, detail="Agent service returned an error") from e
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e


@router.get("/{kb_id}/qa-sessions/{session_id}/files/download")
async def download_qa_session_file(
    kb_id: str,
    session_id: str,
    path: str,
    kb: KnowledgeBase = Depends(get_kb_scoped),
):
    """One artifact as bytes. The agent serves it; this decides whether the caller may have it."""
    if not resolve_agent_url(kb):
        raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")
    from app.services.content.knowledge_bases.qa_agent_proxy import agent_kb_path

    url = agent_kb_path(
            resolve_agent_url(kb) or "", kb_id, f"sessions/{session_id}/files/download"
        )
    try:
        async with httpx.AsyncClient(timeout=60.0) as client:
            upstream = await client.get(url, params={"path": path})
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e
    if upstream.status_code == 404:
        raise HTTPException(status_code=404, detail="File not found")
    if upstream.status_code == 400:
        raise HTTPException(status_code=400, detail="Invalid path")
    if upstream.status_code >= 400:
        raise HTTPException(status_code=502, detail="Agent service returned an error")
    filename = path.rsplit("/", 1)[-1] or "artifact"
    return StreamingResponse(
        iter([upstream.content]),
        media_type=upstream.headers.get("content-type", "application/octet-stream"),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post("/{kb_id}/ask/stream")
async def ask_question_stream(
    kb_id: str,
    body: AskRequest,
    token: str = Depends(require_auth),
    kb: KnowledgeBase = Depends(get_kb_scoped),
    db: AsyncSession = Depends(get_db),
):
    """Proxy streaming NDJSON from the QA agent (delta lines, then done)."""
    if not resolve_agent_url(kb):
        raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")

    from app.services.content.knowledge_bases.qa_agent_proxy import (
        agent_kb_path,
        ask_agent_body_for_kb,
    )

    url = agent_kb_path(resolve_agent_url(kb) or "", kb_id, "ask/stream")
    payload = await ask_agent_body_for_kb(
        db,
        kb=kb,
        question=body.question,
        conversation_history=body.conversation_history,
        access_token=token,
        session_id=body.session_id,
    )

    async def proxy_stream():
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                async with client.stream(
                    "POST",
                    url,
                    json=payload,
                ) as resp:
                    if resp.status_code >= 400:
                        err_body = (await resp.aread()).decode("utf-8", errors="replace")[:800]
                        yield (
                            '{"type":"error","detail":'
                            + json.dumps(err_body or f"HTTP {resp.status_code}")
                            + "}\n"
                        ).encode("utf-8")
                        return
                    async for chunk in resp.aiter_bytes():
                        yield chunk
        except httpx.HTTPError as e:
            logger.error("Agent stream failed at %s: %s", url, e)
            yield (
                '{"type":"error","detail":'
                + json.dumps("Could not reach agent service")
                + "}\n"
            ).encode("utf-8")

    return StreamingResponse(
        proxy_stream(),
        media_type="application/x-ndjson",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
