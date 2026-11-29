"""KB-scoped qa-agent chat threads on ``agent_conversations`` / ``agent_messages``.

One router per surface: KB Q&A (``knowledge_base``) and FAQ assist (``kb_faq``).
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import delete, func, select

from app.services.content.knowledge_bases.qa_agent_proxy import resolve_agent_url
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.platform.boundaries import boundary
from app.services.runtime.agent.shared import (
    _bump_conversation_timestamp,
    _maybe_set_conversation_title_from_first_user_message,
    _msg_to_out,
    _ndjson_line,
)
from app.api.deps import get_jwt_sub
from app.api.auth import require_auth, require_permission
from app.api.kb_router_deps import get_kb_scoped
from app.config import settings
from app.database import get_db
from app.models.agent_models import AgentConversation, AgentMessage
from app.models.knowledge_base import KnowledgeBase
from app.schemas.agent import (
    AgentConversationResponse,
    AgentMessageListResponse,
    AgentMessagePostResponse,
)
from app.schemas.knowledge_base import SearchResult
from app.services.workforce.feedback import votes_for_messages
from app.services.runtime.agent.assistant_stream_parts import (
    WIKI_ASSISTANT_STREAM_PARTS_KEY,
    AssistantStreamPartsBuilder,
)
from app.services.runtime.agent.shared import (
    WIKI_TOOL_TRANSCRIPTS_KEY,
    new_id,
)
from app.services.identity.permissions.permission_catalog import PERM_KB_READ

logger = logging.getLogger(__name__)

KB_READ_DEPS = [Depends(require_permission(PERM_KB_READ))]

KB_QA_SOURCES_KEY = "kb_qa_sources_v1"


def _conv_to_out(c: AgentConversation) -> AgentConversationResponse:
    return AgentConversationResponse(
        id=c.id,
        user_sub=c.user_sub,
        surface=c.surface,
        context=c.context,
        title=c.title,
        created_at=c.created_at,
        updated_at=c.updated_at,
    )


async def _get_kb_conversation(
    db: AsyncSession, conversation_id: str, sub: str, kb_id: str, surface: str
) -> AgentConversation:
    c = await db.get(AgentConversation, conversation_id)
    if not c or c.user_sub != sub:
        raise HTTPException(status_code=404, detail="Conversation not found")
    if c.surface != surface:
        raise HTTPException(status_code=404, detail="Conversation not found")
    ctx_kb = (c.context or {}).get("knowledge_base_id")
    if ctx_kb != kb_id:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return c


class KbAgentConversationCreate(BaseModel):
    title: str | None = Field(default=None, max_length=512)


class KbAgentConversationPatch(BaseModel):
    title: str | None = Field(default=None, max_length=512)


class KbAgentMessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=48000)
    stream: bool = False
    session_id: str | None = None


def _history_before_new_user(msgs: list[AgentMessage]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for m in msgs[:-1]:
        if m.role in ("user", "assistant"):
            out.append({"role": m.role, "content": m.content or ""})
    return out


def _tail_rows_for_kb_agent_context(rows: list[AgentMessage]) -> list[AgentMessage]:
    """Keep the most recent rows so qa-agent request payloads stay bounded on long threads."""
    cap = max(20, settings.agent_kb_qa_max_context_messages)
    if len(rows) <= cap:
        return rows
    return rows[-cap:]


def _sources_to_json(sources: list[SearchResult]) -> list[dict[str, Any]]:
    return [s.model_dump(mode="json") for s in sources]


def _parse_sources(raw: Any) -> list[SearchResult]:
    if not isinstance(raw, list):
        return []
    out: list[SearchResult] = []
    for item in raw:
        if isinstance(item, dict):
            try:
                out.append(SearchResult.model_validate(item))
            except ValidationError:
                continue
    return out


async def _run_kb_ask_non_stream(
    db: AsyncSession,
    kb: KnowledgeBase,
    kb_id: str,
    question: str,
    history: list[dict[str, str]],
    token: str,
    session_id: str | None,
) -> tuple[str, list[SearchResult]]:
    from app.services.content.knowledge_bases.qa_agent_proxy import (
        agent_kb_path,
        ask_agent_body_for_kb,
    )

    # Resolve through the deployment default, not the KB column: a KB that names no agent still has one.
    agent_url = resolve_agent_url(kb)
    if not agent_url:
        raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")
    url = agent_kb_path(agent_url, kb_id, "ask")
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                url,
                json=await ask_agent_body_for_kb(
                    db,
                    kb=kb,
                    question=question,
                    conversation_history=history,
                    access_token=token,
                    session_id=session_id,
                ),
            )
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as e:
        logger.error("Agent returned error: %s %s", e.response.status_code, e.response.text[:200])
        raise HTTPException(status_code=502, detail="Agent service returned an error") from e
    except Exception as e:
        logger.error("Failed to reach agent at %s: %s", url, e)
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e
    answer = str(data.get("answer", "") or "")
    raw_sources = data.get("sources", [])
    sources = _parse_sources(raw_sources)
    return answer, sources


def _assistant_tool_payload(
    tool_traces: list[dict[str, str]],
    sources: list[SearchResult],
    stream_parts: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    tool_payload: dict[str, Any] = {}
    if tool_traces:
        tool_payload[WIKI_TOOL_TRANSCRIPTS_KEY] = tool_traces
    if sources:
        tool_payload[KB_QA_SOURCES_KEY] = _sources_to_json(sources)
    if stream_parts:
        tool_payload[WIKI_ASSISTANT_STREAM_PARTS_KEY] = stream_parts
    return tool_payload or None


async def _ndjson_kb_qa_stream_persist(
    db: AsyncSession,
    kb: KnowledgeBase,
    kb_id: str,
    c: AgentConversation,
    user_m: AgentMessage,
    token: str,
    session_id: str | None,
    question: str,
    history: list[dict[str, str]],
) -> AsyncIterator[bytes]:
    user_out = _msg_to_out(user_m)
    yield _ndjson_line({"type": "user", "message": user_out.model_dump(mode="json")})

    url_base = resolve_agent_url(kb)
    if not url_base:
        err = "qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)"
        asst_m = AgentMessage(
            id=new_id(),
            conversation_id=c.id,
            role="assistant",
            content=f"Error: {err}",
        )
        db.add(asst_m)
        _bump_conversation_timestamp(c)
        await db.flush()
        await db.refresh(asst_m)
        yield _ndjson_line(
            {
                "type": "error",
                "detail": err,
                "message": _msg_to_out(asst_m).model_dump(mode="json"),
            }
        )
        return

    from app.services.content.knowledge_bases.qa_agent_proxy import (
        agent_kb_path,
        ask_agent_body_for_kb,
    )

    stream_url = agent_kb_path(url_base, kb_id, "ask/stream")
    stream_payload = await ask_agent_body_for_kb(
        db,
        kb=kb,
        question=question,
        conversation_history=history,
        access_token=token,
        session_id=session_id,
    )
    acc: list[str] = []
    tool_traces: list[dict[str, str]] = []
    stream_builder = AssistantStreamPartsBuilder()
    terminal = False

    async def _consume_parsed_line(raw_line: bytes, ev: dict[str, Any]) -> AsyncIterator[bytes]:
        nonlocal acc, tool_traces, terminal
        typ = ev.get("type")
        if typ == "done":
            answer = str(ev.get("answer", "") or "")
            sources = _parse_sources(ev.get("sources"))
            stream_parts = stream_builder.parts or None
            asst_m = AgentMessage(
                id=new_id(),
                conversation_id=c.id,
                role="assistant",
                content=answer,
                tool_calls=_assistant_tool_payload(tool_traces, sources, stream_parts),
            )
            db.add(asst_m)
            _bump_conversation_timestamp(c)
            await db.flush()
            await db.refresh(asst_m)
            done_out = {
                "type": "done",
                "answer": answer,
                "sources": _sources_to_json(sources),
                "user": user_out.model_dump(mode="json"),
                "message": _msg_to_out(asst_m).model_dump(mode="json"),
            }
            yield (json.dumps(done_out, ensure_ascii=False) + "\n").encode("utf-8")
            terminal = True
            return
        if typ == "error":
            detail = str(ev.get("detail") or "Error")
            partial = str(ev.get("answer") or "")
            content = partial.strip() or f"Error: {detail}"
            stream_parts = stream_builder.parts or None
            asst_m = AgentMessage(
                id=new_id(),
                conversation_id=c.id,
                role="assistant",
                content=content,
                tool_calls=_assistant_tool_payload(tool_traces, [], stream_parts),
            )
            db.add(asst_m)
            _bump_conversation_timestamp(c)
            await db.flush()
            await db.refresh(asst_m)
            yield _ndjson_line(
                {
                    "type": "error",
                    "detail": detail,
                    "message": _msg_to_out(asst_m).model_dump(mode="json"),
                }
            )
            terminal = True
            return
        elif typ in ("delta", "tool_start", "tool_end", "tool_error"):
            stream_builder.apply_stream_event(ev, acc, tool_traces)
        yield raw_line + b"\n"

    # The KB agent streams an error message to the client rather than breaking the response.
    with boundary("stream the knowledge base answer") as failed:
        async with httpx.AsyncClient(timeout=120.0) as client:
            async with client.stream(
                "POST",
                stream_url,
                json=stream_payload,
            ) as resp:
                if resp.status_code >= 400:
                    err_body = (await resp.aread()).decode("utf-8", errors="replace")[:800]
                    err = err_body or f"HTTP {resp.status_code}"
                    asst_m = AgentMessage(
                        id=new_id(),
                        conversation_id=c.id,
                        role="assistant",
                        content=f"Error: {err}",
                    )
                    db.add(asst_m)
                    _bump_conversation_timestamp(c)
                    await db.flush()
                    await db.refresh(asst_m)
                    yield _ndjson_line(
                        {
                            "type": "error",
                            "detail": err,
                            "message": _msg_to_out(asst_m).model_dump(mode="json"),
                        }
                    )
                    return

                buf = b""
                async for chunk in resp.aiter_bytes():
                    buf += chunk
                    while b"\n" in buf:
                        raw_line, buf = buf.split(b"\n", 1)
                        if not raw_line.strip():
                            continue
                        text = raw_line.decode("utf-8", errors="replace")
                        try:
                            ev = json.loads(text)
                        except json.JSONDecodeError:
                            continue
                        if not isinstance(ev, dict):
                            yield raw_line + b"\n"
                            continue
                        async for outb in _consume_parsed_line(raw_line, ev):
                            yield outb
                        if terminal:
                            return

                tail = buf.strip()
                if tail:
                    text = tail.decode("utf-8", errors="replace")
                    try:
                        ev = json.loads(text)
                    except json.JSONDecodeError:
                        pass
                    else:
                        if isinstance(ev, dict):
                            async for outb in _consume_parsed_line(tail, ev):
                                yield outb
                            if terminal:
                                return

    if failed:
        err = str(failed[0]) or type(failed[0]).__name__
        asst_m = AgentMessage(
            id=new_id(),
            conversation_id=c.id,
            role="assistant",
            content=f"Error: {err}",
        )
        db.add(asst_m)
        _bump_conversation_timestamp(c)
        await db.flush()
        await db.refresh(asst_m)
        yield _ndjson_line(
            {
                "type": "error",
                "detail": err,
                "message": _msg_to_out(asst_m).model_dump(mode="json"),
            }
        )
        return

    if terminal:
        return

    text = "".join(acc).strip()
    if text or tool_traces:
        sources: list[SearchResult] = []
        stream_parts = stream_builder.parts or None
        asst_m = AgentMessage(
            id=new_id(),
            conversation_id=c.id,
            role="assistant",
            content=text or "(Stream ended before a final summary.)",
            tool_calls=_assistant_tool_payload(tool_traces, sources, stream_parts),
        )
        db.add(asst_m)
        _bump_conversation_timestamp(c)
        await db.flush()
        await db.refresh(asst_m)
        done_out = {
            "type": "done",
            "answer": text,
            "sources": _sources_to_json(sources),
            "user": user_out.model_dump(mode="json"),
            "message": _msg_to_out(asst_m).model_dump(mode="json"),
            "stream_ended_without_agent_done": True,
        }
        yield (json.dumps(done_out, ensure_ascii=False) + "\n").encode("utf-8")
        return

    asst_m = AgentMessage(
        id=new_id(),
        conversation_id=c.id,
        role="assistant",
        content="Error: incomplete response from agent",
        tool_calls=_assistant_tool_payload(tool_traces, []),
    )
    db.add(asst_m)
    _bump_conversation_timestamp(c)
    await db.flush()
    await db.refresh(asst_m)
    yield _ndjson_line(
        {
            "type": "error",
            "detail": "incomplete response from agent",
            "message": _msg_to_out(asst_m).model_dump(mode="json"),
        }
    )


def build_kb_conversation_router(surface: str, path_segment: str) -> APIRouter:
    router = APIRouter(tags=["knowledge-bases"])

    @router.get(
        f"/{{kb_id}}/{path_segment}",
        response_model=list[AgentConversationResponse],
        dependencies=KB_READ_DEPS,
    )
    async def list_kb_agent_conversations(
        kb_id: str,
        request: Request,
        limit: int = Query(default=50, ge=1, le=100),
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        sub = get_jwt_sub(request)
        r = await db.execute(
            select(AgentConversation)
            .where(
                AgentConversation.user_sub == sub,
                AgentConversation.surface == surface,
                AgentConversation.context.contains({"knowledge_base_id": kb_id}),
            )
            .order_by(AgentConversation.updated_at.desc())
            .limit(limit)
        )
        return [_conv_to_out(c) for c in r.scalars().all()]

    @router.post(
        f"/{{kb_id}}/{path_segment}",
        response_model=AgentConversationResponse,
        status_code=201,
        dependencies=KB_READ_DEPS,
    )
    async def create_kb_agent_conversation(
        kb_id: str,
        request: Request,
        body: KbAgentConversationCreate,
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        sub = get_jwt_sub(request)
        c = AgentConversation(
            id=str(uuid.uuid4()),
            user_sub=sub,
            surface=surface,
            context={"knowledge_base_id": kb_id},
            title=body.title,
        )
        db.add(c)
        await db.flush()
        await db.refresh(c)
        return _conv_to_out(c)

    @router.delete(
        f"/{{kb_id}}/{path_segment}/{{conversation_id}}",
        status_code=204,
        dependencies=KB_READ_DEPS,
    )
    async def delete_kb_agent_conversation(
        kb_id: str,
        conversation_id: str,
        request: Request,
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        c = await _get_kb_conversation(db, conversation_id, get_jwt_sub(request), kb_id, surface)
        await db.delete(c)
        await db.flush()

    @router.patch(
        f"/{{kb_id}}/{path_segment}/{{conversation_id}}",
        response_model=AgentConversationResponse,
        dependencies=KB_READ_DEPS,
    )
    async def patch_kb_agent_conversation(
        kb_id: str,
        conversation_id: str,
        request: Request,
        body: KbAgentConversationPatch,
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        c = await _get_kb_conversation(db, conversation_id, get_jwt_sub(request), kb_id, surface)
        if body.title is not None:
            c.title = body.title
        await db.flush()
        await db.refresh(c)
        return _conv_to_out(c)

    @router.get(
        f"/{{kb_id}}/{path_segment}/{{conversation_id}}/messages",
        response_model=AgentMessageListResponse,
        dependencies=KB_READ_DEPS,
    )
    async def list_kb_agent_messages(
        kb_id: str,
        conversation_id: str,
        request: Request,
        limit: int = Query(default=100, ge=1, le=500),
        offset: int = Query(default=0, ge=0),
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        await _get_kb_conversation(db, conversation_id, get_jwt_sub(request), kb_id, surface)
        total = (
            await db.execute(
                select(func.count()).select_from(AgentMessage).where(AgentMessage.conversation_id == conversation_id)
            )
        ).scalar_one()
        total_i = int(total or 0)
        r = await db.execute(
            select(AgentMessage)
            .where(AgentMessage.conversation_id == conversation_id)
            .order_by(AgentMessage.created_at, AgentMessage.id)
            .offset(offset)
            .limit(limit)
        )
        rows = list(r.scalars().all())
        votes = await votes_for_messages(
            db, [m.id for m in rows], actor_sub=get_jwt_sub(request)
        )
        return AgentMessageListResponse(
            items=[
                _msg_to_out(m).model_copy(update={"feedback": votes.get(m.id)})
                for m in rows
            ],
            total=total_i,
            limit=limit,
            offset=offset,
        )

    @router.delete(
        f"/{{kb_id}}/{path_segment}/{{conversation_id}}/messages/from/{{message_id}}",
        dependencies=KB_READ_DEPS,
    )
    async def delete_kb_agent_messages_from(
        kb_id: str,
        conversation_id: str,
        message_id: str,
        request: Request,
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        _ = kb
        c = await _get_kb_conversation(db, conversation_id, get_jwt_sub(request), kb_id, surface)
        r = await db.execute(
            select(AgentMessage.id)
            .where(AgentMessage.conversation_id == conversation_id)
            .order_by(AgentMessage.created_at, AgentMessage.id)
        )
        ordered_ids = [row[0] for row in r.all()]
        if message_id not in ordered_ids:
            raise HTTPException(status_code=404, detail="Message not found in this conversation")
        from_idx = ordered_ids.index(message_id)
        to_delete = ordered_ids[from_idx:]
        res = await db.execute(delete(AgentMessage).where(AgentMessage.id.in_(to_delete)))
        n = int(res.rowcount or 0)
        if n:
            _bump_conversation_timestamp(c)
        await db.flush()
        return {"deleted": n}

    @router.post(
        f"/{{kb_id}}/{path_segment}/{{conversation_id}}/messages",
        dependencies=KB_READ_DEPS,
    )
    async def post_kb_agent_message(
        kb_id: str,
        conversation_id: str,
        request: Request,
        body: KbAgentMessageCreate,
        token: str = Depends(require_auth),
        kb: KnowledgeBase = Depends(get_kb_scoped),
        db: AsyncSession = Depends(get_db),
    ):
        c = await _get_kb_conversation(db, conversation_id, get_jwt_sub(request), kb_id, surface)
        if not resolve_agent_url(kb):
            raise HTTPException(status_code=400, detail="qa-agent URL is not configured: set OPENKMS_QA_AGENT_URL (or the knowledge base's agent_url)")

        r = await db.execute(
            select(AgentMessage)
            .where(AgentMessage.conversation_id == c.id)
            .order_by(AgentMessage.created_at)
        )
        prior_rows = list(r.scalars().all())
        prior_for_context = _tail_rows_for_kb_agent_context(prior_rows)

        user_m = AgentMessage(
            id=new_id(),
            conversation_id=c.id,
            role="user",
            content=body.content,
        )
        db.add(user_m)
        await db.flush()
        await db.refresh(user_m)

        all_rows = prior_for_context + [user_m]
        history = _history_before_new_user(all_rows)
        question = body.content

        await _maybe_set_conversation_title_from_first_user_message(db, c, body.content)
        _bump_conversation_timestamp(c)
        await db.flush()

        if body.stream:
            return StreamingResponse(
                _ndjson_kb_qa_stream_persist(
                    db,
                    kb,
                    kb_id,
                    c,
                    user_m,
                    token,
                    body.session_id,
                    question,
                    history,
                ),
                media_type="application/x-ndjson",
                headers={
                    "Cache-Control": "no-cache",
                    "Connection": "keep-alive",
                    "X-Accel-Buffering": "no",
                },
            )

        answer, sources = await _run_kb_ask_non_stream(
            db, kb, kb_id, question, history, token, body.session_id
        )
        tool_payload: dict[str, Any] = {}
        if sources:
            tool_payload[KB_QA_SOURCES_KEY] = _sources_to_json(sources)
        asst_m = AgentMessage(
            id=new_id(),
            conversation_id=c.id,
            role="assistant",
            content=answer,
            tool_calls=tool_payload or None,
        )
        db.add(asst_m)
        _bump_conversation_timestamp(c)
        await db.flush()
        await db.refresh(asst_m)
        return AgentMessagePostResponse(message=_msg_to_out(user_m), assistant=_msg_to_out(asst_m))

    return router

router = build_kb_conversation_router("knowledge_base", "agent-conversations")
faq_router = build_kb_conversation_router("kb_faq", "faq-assist-conversations")
