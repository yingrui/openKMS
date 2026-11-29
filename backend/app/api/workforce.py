"""Workforce agents — externally-serving Q&A services built on knowledge bases.

Two routers, because they answer to two different callers:

- **management** (`/api/workforce/...`): a signed-in user configures agents. Owner-scoped: an agent is
  visible to the person who created it and to admins, and to nobody else.
- **service** (`POST /api/workforce/agents/{id}/ask`): an integrator calls with the agent's own
  credential. `authenticate_request` resolves that credential to the owner's identity plus
  `openkms_workforce_agent_id`, and the strict-permission middleware holds it to reads.

See `docs/features/workforce.md`.
"""

from __future__ import annotations

import logging
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import authenticate_request, jwt_payload_is_admin, require_auth
from app.config import settings
from app.database import get_db
from app.models.connector import Connector
from app.models.knowledge_base import KnowledgeBase
from app.models.workforce_skill import (
    SKILL_VERSION_PUBLISHED,
    WorkforceSkill,
    WorkforceSkillVersion,
)
from app.models.agent_models import AgentMessage
from app.models.workforce_issue import ISSUE_NEGATIVE_FEEDBACK, ISSUE_OPEN, ISSUE_REFUSAL, WorkforceIssue
from app.services.workforce.issues import apply_status, close_for_source, excerpt, open_issue
from app.models.workforce_agent import (
    WorkforceAnswerFeedback,
    AGENT_STATUS_ACTIVE,
    AGENT_STATUS_PAUSED,
    AGENT_STATUS_ARCHIVED,
    WorkforceAgent,
    WorkforceAgentCredential,
    WorkforceAgentKB,
    WorkforceAgentOntologyGroup,
    WorkforceAgentSemanticModel,
)
from app.schemas.workforce import (
    WorkforceAvailableSkill,
    WorkforceWebSearchConnectorSet,
    WorkforcePromptPreviewRequest,
    WorkforceInstalledSkill,
    WorkforcePromptPreviewResponse,
    WorkforceSkillInstall,
    WorkforceAgentCreate,
    WorkforceAgentDetailResponse,
    WorkforceAgentKBAdd,
    WorkforceAgentKBBinding,
    WorkforceAgentListResponse,
    WorkforceAgentOntologyGroupAdd,
    WorkforceAgentOntologyGroupBinding,
    WorkforceAgentSemanticModelAdd,
    WorkforceAgentSemanticModelBinding,
    WorkforceAgentUpdate,
    WorkforceAskRequest,
    WorkforceAskResponse,
    WorkforceCredentialCreate,
    WorkforceCredentialCreatedResponse,
    WorkforceCredentialListItem,
    WorkforceCredentialListResponse,
    WorkforceFeedbackRequest,
    WorkforceFeedbackResponse,
    WorkforceAgentUsage,
    WorkforceAgentUsageResponse,
    WorkforceIssueListResponse,
    WorkforceIssueResponse,
    WorkforceIssueUpdate,
)
from app.services.content.knowledge_bases.qa_agent_proxy import (
    agent_error,
    base_instruction_for,
    agent_kb_path,
    ask_agent_body,
    resolve_agent_url,
)
from app.services.identity.acl.resource_acl_constants import (
    PERM_READ,
    RT_KNOWLEDGE_BASE,
    RT_SEMANTIC_MODEL,
)
from app.services.identity.acl.resource_guard import resource_allowed
from app.services.identity.permissions.permission_resolution import jwt_realm_role_names
from app.services.workforce.agent_config import (
    agent_config_payload,
    agent_tools_for,
    web_search_connector_id,
    runtime_config,
)
from app.services.workforce.credentials import mint_credential
from app.services.workforce.data_scope import data_scope_for_agent
from app.services.workforce.usage import ACTIVITY_WINDOW_DAYS, empty_usage, usage_by_agent
from app.services.workforce.read import (
    agent_detail,
    agent_to_response,
    counts_by_agent,
    default_agent_for_kb,
    kb_bindings,
    ontology_group_bindings,
    require_agent,
    require_agent_write,
    semantic_model_bindings,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/workforce", tags=["workforce"], dependencies=[Depends(require_auth)])
service_router = APIRouter(prefix="/workforce", tags=["workforce-service"])

_EMPTY_COUNTS = {
    "knowledge_base_count": 0,
    "semantic_model_count": 0,
    "ontology_group_count": 0,
    "credential_count": 0,
}


def _principal(request: Request) -> tuple[str, str | None]:
    """The signed-in user (subject + display name) an agent would be created for."""
    payload = request.state.openkms_jwt_payload
    sub = payload.get("sub")
    if not isinstance(sub, str) or not sub:
        raise HTTPException(status_code=403, detail="Authentication required")
    name = payload.get("preferred_username") or payload.get("name")
    return sub, (str(name)[:256] if isinstance(name, str) and name.strip() else None)


async def _bind_kb(
    db: AsyncSession,
    request: Request,
    *,
    agent_id: str,
    kb_id: str,
    label: str | None,
    priority: int,
) -> WorkforceAgentKB:
    """Bind one knowledge source, refusing a source the agent's creator cannot read.

    The agent is a delegation of the creator's read access, so a binding they could not read would be
    the agent looking at something on their behalf that they cannot look at themselves.
    """
    if await db.get(KnowledgeBase, kb_id) is None:
        raise HTTPException(status_code=404, detail="Knowledge base not found")
    if not await resource_allowed(db, request, RT_KNOWLEDGE_BASE, kb_id, PERM_READ):
        raise HTTPException(status_code=404, detail="Knowledge base not found")
    existing = (
        await db.execute(
            select(WorkforceAgentKB).where(
                WorkforceAgentKB.agent_id == agent_id,
                WorkforceAgentKB.knowledge_base_id == kb_id,
            )
        )
    ).scalars().first()
    if existing is not None:
        existing.label = label
        existing.priority = priority
        return existing
    row = WorkforceAgentKB(
        id=str(uuid.uuid4()),
        agent_id=agent_id,
        knowledge_base_id=kb_id,
        label=label,
        priority=priority,
    )
    db.add(row)
    await db.flush()
    return row


# --- Agents ---


@router.get("/agents", response_model=WorkforceAgentListResponse)
async def list_agents(
    request: Request,
    limit: int = 50,
    offset: int = 0,
    db: AsyncSession = Depends(get_db),
):
    sub, _ = _principal(request)
    # Paused rows stay listed: hiding one would leave its owner no way to resume it.
    serving = WorkforceAgent.status.in_((AGENT_STATUS_ACTIVE, AGENT_STATUS_PAUSED))
    q = select(WorkforceAgent).where(serving)
    count_q = select(func.count()).select_from(WorkforceAgent).where(serving)
    if not jwt_payload_is_admin(request.state.openkms_jwt_payload):
        q = q.where(WorkforceAgent.owner_sub == sub)
        count_q = count_q.where(WorkforceAgent.owner_sub == sub)
    total = int((await db.execute(count_q)).scalar_one())
    rows = list(
        (await db.execute(q.order_by(WorkforceAgent.created_at.desc()).offset(offset).limit(limit)))
        .scalars()
        .all()
    )
    counts = await counts_by_agent(db, [a.id for a in rows])
    return WorkforceAgentListResponse(
        items=[agent_to_response(a, counts.get(a.id, _EMPTY_COUNTS)) for a in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.post("/agents", response_model=WorkforceAgentDetailResponse, status_code=201)
async def create_agent(
    body: WorkforceAgentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    sub, name = _principal(request)
    agent = WorkforceAgent(
        id=str(uuid.uuid4()),
        name=body.name.strip(),
        description=body.description,
        owner_sub=sub,
        owner_name=name,
        status=AGENT_STATUS_ACTIVE,
        agent_tools=body.agent_tools,
        agent_config=agent_config_payload(body.agent_config),
    )
    db.add(agent)
    await db.flush()
    for kb_id in dict.fromkeys(body.knowledge_base_ids):
        await _bind_kb(db, request, agent_id=agent.id, kb_id=kb_id, label=None, priority=0)
    await db.commit()
    await db.refresh(agent)
    return await agent_detail(db, agent)


async def _scoped(db: AsyncSession, request: Request, agent_id: str, *, write: bool) -> WorkforceAgent:
    sub, _ = _principal(request)
    loader = require_agent_write if write else require_agent
    return await loader(
        db,
        agent_id,
        viewer_sub=sub,
        is_admin=jwt_payload_is_admin(request.state.openkms_jwt_payload),
    )


@router.get("/agents/{agent_id}", response_model=WorkforceAgentDetailResponse)
async def get_agent(
    agent_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    return await agent_detail(db, await _scoped(db, request, agent_id, write=False))


@router.put("/agents/{agent_id}", response_model=WorkforceAgentDetailResponse)
async def update_agent(
    agent_id: str,
    body: WorkforceAgentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    agent = await _scoped(db, request, agent_id, write=True)
    sent = body.model_dump(exclude_unset=True)
    if "name" in sent and sent["name"] is not None:
        agent.name = str(sent["name"]).strip()
    if "description" in sent:
        agent.description = sent["description"]
    if "agent_tools" in sent:
        agent.agent_tools = sent["agent_tools"]
    if "agent_config" in sent:
        agent.agent_config = agent_config_payload(body.agent_config)
    await db.commit()
    await db.refresh(agent)
    return await agent_detail(db, agent)


@router.delete("/agents/{agent_id}", status_code=204)
async def archive_agent(
    agent_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Delete the service without losing the record: the row stays (bindings and audit keep pointing at it), the
    credentials stop working immediately, and the UI stops listing it.

    The word matters. There is no restore endpoint, so calling this "archive" in the interface promised something
    reversible that is not; it is a delete as far as a reader is concerned, and the confirm text says what survives.
    `status = archived` is the storage value for that state.
    """
    agent = await _scoped(db, request, agent_id, write=False)
    agent.status = AGENT_STATUS_ARCHIVED
    await db.commit()
    return None


@router.put(
    "/agents/{agent_id}/web-search-connector", response_model=WorkforceAgentDetailResponse
)
async def set_web_search_connector(
    agent_id: str,
    body: WorkforceWebSearchConnectorSet,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Bind (or clear) the one connector that answers `search_web` for this agent.

    A single binding: two providers answer the same question, so which one is a deployment decision rather than a model
    choice. The connector must exist, be enabled, and be a search tool — a sync connector would answer nothing.
    """
    agent = await _scoped(db, request, agent_id, write=True)
    if body.connector_id is None:
        agent.web_search_connector_id = None
    else:
        connector = await db.get(Connector, body.connector_id)
        from app.services.data.connectors.connector_catalog import CATEGORY_SEARCH_TOOL, get_kind_spec

        spec = get_kind_spec(connector.kind) if connector is not None else None
        if connector is None or spec is None or spec.category != CATEGORY_SEARCH_TOOL:
            raise HTTPException(status_code=400, detail="Not a web search connector")
        if not connector.enabled:
            raise HTTPException(status_code=400, detail="Connector is disabled")
        agent.web_search_connector_id = connector.id
    await db.commit()
    await db.refresh(agent)
    return await agent_detail(db, agent)


@router.post("/agents/{agent_id}/pause", response_model=WorkforceAgentDetailResponse)
async def pause_agent(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    """Stop serving without losing the configuration or the credentials. Archive means delete; this means "not now"."""
    agent = await _scoped(db, request, agent_id, write=True)
    agent.status = AGENT_STATUS_PAUSED
    await db.commit()
    await db.refresh(agent)
    return await agent_detail(db, agent)


@router.post("/agents/{agent_id}/resume", response_model=WorkforceAgentDetailResponse)
async def resume_agent(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    agent = await _scoped(db, request, agent_id, write=True)
    agent.status = AGENT_STATUS_ACTIVE
    await db.commit()
    await db.refresh(agent)
    return await agent_detail(db, agent)


@router.get("/agents/{agent_id}/skills", response_model=list[WorkforceInstalledSkill])
async def list_agent_skills(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    """The workforce skills installed on this agent, resolved against that registry."""
    agent = await _scoped(db, request, agent_id, write=False)
    installed = dict(agent.installed_skills or {})
    rows = (
        await db.execute(select(WorkforceSkill).where(WorkforceSkill.id.in_(installed.keys())))
    ).scalars().all() if installed else []
    by_id = {skill.id: skill for skill in rows}
    out: list[WorkforceInstalledSkill] = []
    for skill_id, version in installed.items():
        skill = by_id.get(skill_id)
        out.append(
            WorkforceInstalledSkill(
                skill_id=skill_id,
                display_name=skill.name if skill else skill_id,
                version=str(version or ""),
                # A registry entry can disappear while an agent still names it; say so instead of hiding the row.
                available=skill is not None,
            )
        )
    return sorted(out, key=lambda s: s.display_name.lower())


@router.get("/agents/{agent_id}/skills/available", response_model=list[WorkforceAvailableSkill])
async def list_available_skills(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    """Skills in the workforce registry that have at least one installable version.

    `versions` lists published releases only: a deprecated one is history, and a draft is not a
    thing anyone can install.
    """
    await _scoped(db, request, agent_id, write=False)
    skills = (
        await db.execute(select(WorkforceSkill).order_by(WorkforceSkill.name))
    ).scalars().all()
    out: list[WorkforceAvailableSkill] = []
    for skill in skills:
        versions = (
            await db.execute(
                select(WorkforceSkillVersion.version)
                .where(
                    WorkforceSkillVersion.skill_id == skill.id,
                    WorkforceSkillVersion.status == SKILL_VERSION_PUBLISHED,
                )
                .order_by(WorkforceSkillVersion.created_at.desc())
            )
        ).scalars().all()
        if not versions:
            continue
        out.append(
            WorkforceAvailableSkill(
                skill_id=skill.id,
                display_name=skill.name,
                default_version=versions[0],
                versions=list(versions),
            )
        )
    return out


@router.post("/agents/{agent_id}/skills", response_model=list[WorkforceInstalledSkill], status_code=201)
async def install_agent_skill(
    agent_id: str,
    body: WorkforceSkillInstall,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Install a published version of a workforce skill. An explicit version matters: upgrading is a decision."""
    agent = await _scoped(db, request, agent_id, write=True)
    skill = await db.get(WorkforceSkill, body.skill_id)
    if skill is None:
        raise HTTPException(status_code=404, detail="Skill not found")
    published = (
        await db.execute(
            select(WorkforceSkillVersion)
            .where(
                WorkforceSkillVersion.skill_id == skill.id,
                WorkforceSkillVersion.status == SKILL_VERSION_PUBLISHED,
            )
            .order_by(WorkforceSkillVersion.created_at.desc())
        )
    ).scalars().all()
    if not published:
        raise HTTPException(status_code=400, detail="Skill has no published version")
    version = body.version or published[0].version
    if all(row.version != version for row in published):
        raise HTTPException(status_code=400, detail="Version is not published")
    installed = dict(agent.installed_skills or {})
    installed[skill.id] = version
    agent.installed_skills = installed
    await db.commit()
    return await list_agent_skills(agent_id, request, db)


@router.delete("/agents/{agent_id}/skills/{skill_id}", response_model=list[WorkforceInstalledSkill])
async def uninstall_agent_skill(
    agent_id: str,
    skill_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    agent = await _scoped(db, request, agent_id, write=True)
    installed = dict(agent.installed_skills or {})
    installed.pop(skill_id, None)
    agent.installed_skills = installed or None
    await db.commit()
    return await list_agent_skills(agent_id, request, db)


@router.post("/agents/{agent_id}/prompt-preview", response_model=WorkforcePromptPreviewResponse)
async def agent_prompt_preview(
    agent_id: str,
    kb_id: str,
    request: Request,
    body: WorkforcePromptPreviewRequest | None = None,
    db: AsyncSession = Depends(get_db),
):
    """The system prompt the model actually receives, plus the text that becomes AGENTS.md.

    Assembled by the qa-agent, not here: a second implementation in the backend would drift from the one that runs.
    The knowledge source is only needed to reach that agent and to supply its retrieval settings.
    """
    kb = await db.get(KnowledgeBase, kb_id)
    if kb is None:
        raise HTTPException(status_code=404, detail="Knowledge source not found")
    linked = (
        await db.execute(
            select(WorkforceAgentKB).where(
                WorkforceAgentKB.agent_id == agent_id,
                WorkforceAgentKB.knowledge_base_id == kb_id,
            )
        )
    ).scalars().first()
    if linked is None:
        raise HTTPException(status_code=404, detail="Knowledge source is not bound to this agent")
    agent = await _scoped(db, request, agent_id, write=False)

    url = resolve_agent_url(kb)
    if not url:
        raise HTTPException(status_code=400, detail="No QA agent URL configured for this deployment")

    runtime = runtime_config(kb, agent)
    # Preview what is on screen, not what was last saved: an author editing a prompt expects the preview to follow the
    # text they are typing, and asking them to save first to see the effect is the opposite of a preview.
    if body is not None:
        prompts = dict(runtime.get("prompts") or {})
        if body.system_prompt is not None:
            prompts["system_prompt"] = body.system_prompt or None
        if body.agents_md is not None:
            prompts["agents_md"] = body.agents_md or None
        runtime["prompts"] = prompts

    request_body = {
        "agent_tools": agent_tools_for(agent),
        "agent_config": runtime,
        "installed_skills": dict(agent.installed_skills or {}),
        "agent_name": agent.name,
        "agent_description": agent.description,
        # The preview must show the same bound-data section the answer carries; omitting it teaches the author the wrong
        # thing about what the model sees.
        "data_scope": await data_scope_for_agent(db, agent),
    }
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(agent_kb_path(url, kb.id, "prompt-preview"), json=request_body)
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as e:
        raise agent_error(e) from e
    except httpx.HTTPError as e:
        logger.error("Prompt preview could not reach %s: %s", url, e)
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e

    return WorkforcePromptPreviewResponse(
        system_prompt=str(data.get("system_prompt") or ""),
        sections=list(data.get("sections") or []),
        base_instruction=data.get("base_instruction"),
        agents_md=data.get("agents_md"),
    )


# --- Knowledge sources ---


@router.get("/agents/{agent_id}/knowledge-bases", response_model=list[WorkforceAgentKBBinding])
async def list_agent_kbs(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    await _scoped(db, request, agent_id, write=False)
    return await kb_bindings(db, agent_id)


@router.post(
    "/agents/{agent_id}/knowledge-bases",
    response_model=WorkforceAgentKBBinding,
    status_code=201,
)
async def add_agent_kb(
    agent_id: str,
    body: WorkforceAgentKBAdd,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    row = await _bind_kb(
        db,
        request,
        agent_id=agent_id,
        kb_id=body.knowledge_base_id,
        label=body.label,
        priority=body.priority,
    )
    await db.commit()
    kb = await db.get(KnowledgeBase, row.knowledge_base_id)
    return WorkforceAgentKBBinding(
        id=row.id,
        knowledge_base_id=row.knowledge_base_id,
        knowledge_base_name=kb.name if kb is not None else None,
        label=row.label,
        priority=row.priority,
        created_at=row.created_at,
    )


@router.delete("/agents/{agent_id}/knowledge-bases/{binding_id}", status_code=204)
async def remove_agent_kb(
    agent_id: str,
    binding_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    await db.execute(
        delete(WorkforceAgentKB).where(
            WorkforceAgentKB.id == binding_id, WorkforceAgentKB.agent_id == agent_id
        )
    )
    await db.commit()
    return None


# --- Catalog / Ontology scope ---


@router.get(
    "/agents/{agent_id}/semantic-models", response_model=list[WorkforceAgentSemanticModelBinding]
)
async def list_agent_models(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    await _scoped(db, request, agent_id, write=False)
    return await semantic_model_bindings(db, agent_id)


@router.post(
    "/agents/{agent_id}/semantic-models",
    response_model=WorkforceAgentSemanticModelBinding,
    status_code=201,
)
async def add_agent_model(
    agent_id: str,
    body: WorkforceAgentSemanticModelAdd,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    from app.models.semantic_model import SemanticModel

    model = await db.get(SemanticModel, body.semantic_model_id)
    if model is None or not await resource_allowed(
        db, request, RT_SEMANTIC_MODEL, body.semantic_model_id, PERM_READ
    ):
        raise HTTPException(status_code=404, detail="Semantic model not found")
    existing = (
        await db.execute(
            select(WorkforceAgentSemanticModel).where(
                WorkforceAgentSemanticModel.agent_id == agent_id,
                WorkforceAgentSemanticModel.semantic_model_id == body.semantic_model_id,
            )
        )
    ).scalars().first()
    if existing is None:
        existing = WorkforceAgentSemanticModel(
            id=str(uuid.uuid4()),
            agent_id=agent_id,
            semantic_model_id=body.semantic_model_id,
        )
        db.add(existing)
        await db.commit()
        await db.refresh(existing)
    return WorkforceAgentSemanticModelBinding(
        id=existing.id,
        semantic_model_id=existing.semantic_model_id,
        name=model.name,
        description=model.description,
        created_at=existing.created_at,
    )


@router.delete("/agents/{agent_id}/semantic-models/{binding_id}", status_code=204)
async def remove_agent_model(
    agent_id: str,
    binding_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    await db.execute(
        delete(WorkforceAgentSemanticModel).where(
            WorkforceAgentSemanticModel.id == binding_id,
            WorkforceAgentSemanticModel.agent_id == agent_id,
        )
    )
    await db.commit()
    return None


@router.get(
    "/agents/{agent_id}/ontology-groups", response_model=list[WorkforceAgentOntologyGroupBinding]
)
async def list_agent_groups(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    await _scoped(db, request, agent_id, write=False)
    return await ontology_group_bindings(db, agent_id)


@router.post(
    "/agents/{agent_id}/ontology-groups",
    response_model=WorkforceAgentOntologyGroupBinding,
    status_code=201,
)
async def add_agent_group(
    agent_id: str,
    body: WorkforceAgentOntologyGroupAdd,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    from app.models.ontology_function import OntologyGroup

    group = await db.get(OntologyGroup, body.ontology_group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Ontology group not found")
    existing = (
        await db.execute(
            select(WorkforceAgentOntologyGroup).where(
                WorkforceAgentOntologyGroup.agent_id == agent_id,
                WorkforceAgentOntologyGroup.ontology_group_id == body.ontology_group_id,
            )
        )
    ).scalars().first()
    if existing is None:
        existing = WorkforceAgentOntologyGroup(
            id=str(uuid.uuid4()),
            agent_id=agent_id,
            ontology_group_id=body.ontology_group_id,
        )
        db.add(existing)
        await db.commit()
        await db.refresh(existing)
    return WorkforceAgentOntologyGroupBinding(
        id=existing.id,
        ontology_group_id=existing.ontology_group_id,
        display_name=group.display_name,
        description=group.description,
        created_at=existing.created_at,
    )


@router.delete("/agents/{agent_id}/ontology-groups/{binding_id}", status_code=204)
async def remove_agent_group(
    agent_id: str,
    binding_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    await db.execute(
        delete(WorkforceAgentOntologyGroup).where(
            WorkforceAgentOntologyGroup.id == binding_id,
            WorkforceAgentOntologyGroup.agent_id == agent_id,
        )
    )
    await db.commit()
    return None


# --- Credentials ---


def _credential_mode(request: Request) -> tuple[str, list[str] | None]:
    if settings.auth_mode == "local":
        return "local", None
    return "oidc", sorted(jwt_realm_role_names(request.state.openkms_jwt_payload))


@router.get("/agents/{agent_id}/credentials", response_model=WorkforceCredentialListResponse)
async def list_credentials(agent_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    await _scoped(db, request, agent_id, write=False)
    rows = (
        await db.execute(
            select(WorkforceAgentCredential)
            .where(WorkforceAgentCredential.agent_id == agent_id)
            .order_by(WorkforceAgentCredential.created_at.desc())
        )
    ).scalars().all()
    return WorkforceCredentialListResponse(
        items=[WorkforceCredentialListItem.model_validate(r) for r in rows]
    )


@router.post(
    "/agents/{agent_id}/credentials",
    response_model=WorkforceCredentialCreatedResponse,
    status_code=201,
)
async def create_credential(
    agent_id: str,
    body: WorkforceCredentialCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    agent = await _scoped(db, request, agent_id, write=True)
    mode, roles = _credential_mode(request)
    row, token = await mint_credential(
        db, agent_id=agent.id, name=body.name, auth_mode=mode, oidc_realm_roles=roles
    )
    await db.commit()
    await db.refresh(row)
    return WorkforceCredentialCreatedResponse(
        id=row.id,
        name=row.name,
        token=token,
        key_prefix=row.key_prefix,
        created_at=row.created_at,
    )


@router.delete("/agents/{agent_id}/credentials/{credential_id}", status_code=204)
async def revoke_credential(
    agent_id: str,
    credential_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    await _scoped(db, request, agent_id, write=True)
    from datetime import datetime, timezone

    row = await db.get(WorkforceAgentCredential, credential_id)
    if row is None or row.agent_id != agent_id:
        raise HTTPException(status_code=404, detail="Credential not found")
    row.revoked_at = datetime.now(timezone.utc)
    await db.commit()
    return None


# --- Service plane ---


async def require_agent_credential(
    request: Request, db: AsyncSession = Depends(get_db)
) -> WorkforceAgent:
    """The caller must present an agent credential — a session is not a substitute.

    In strict permission mode the middleware has already authenticated the request; this dependency is
    what makes the endpoint work in every mode, and it is the only place that says "this is a service
    call" rather than "a person clicked something".
    """
    await authenticate_request(request, db)
    agent = getattr(request.state, "openkms_workforce_agent", None)
    if agent is None:
        raise HTTPException(
            status_code=403, detail="A workforce agent credential is required for this endpoint"
        )
    return agent


@service_router.post("/agents/{agent_id}/ask", response_model=WorkforceAskResponse)
async def ask_agent(
    agent_id: str,
    body: WorkforceAskRequest,
    request: Request,
    credential_agent: WorkforceAgent = Depends(require_agent_credential),
    db: AsyncSession = Depends(get_db),
):
    """Answer one question from one bound knowledge source, as this agent.

    The caller presents the agent's credential. `authenticate_request` has already resolved it to the
    owner's identity; what is left is to prove the credential belongs to *this* agent and that the
    named knowledge source is one the agent may answer from.
    """
    agent = credential_agent
    if agent.id != agent_id:
        raise HTTPException(status_code=403, detail="Credential does not belong to this agent")
    if agent.status == AGENT_STATUS_PAUSED:
        # 503: the service exists and is configured, it is just not answering right now. 409 would read as a mistake.
        paused = (agent.agent_config or {}).get("answer_policy", {}).get("paused_message")
        raise HTTPException(
            status_code=503,
            detail={
                "code": "AGENT_PAUSED",
                "message": paused or "This service is temporarily unavailable.",
            },
        )
    if agent.status != AGENT_STATUS_ACTIVE:
        raise HTTPException(status_code=409, detail="Workforce agent is archived")

    bound = (
        await db.execute(
            select(WorkforceAgentKB).where(
                WorkforceAgentKB.agent_id == agent.id,
                WorkforceAgentKB.knowledge_base_id == body.kb_id,
            )
        )
    ).scalars().first()
    if bound is None:
        raise HTTPException(status_code=404, detail="Knowledge source is not bound to this agent")
    kb = await db.get(KnowledgeBase, body.kb_id)
    if kb is None:
        raise HTTPException(status_code=404, detail="Knowledge source not found")

    url = resolve_agent_url(kb)
    if not url:
        raise HTTPException(status_code=400, detail="No QA agent URL configured for this deployment")

    # Attribute the audit row to the agent, keeping the owner as the subject it acts for.
    payload = dict(request.state.openkms_jwt_payload)
    payload["preferred_username"] = agent.name
    payload["name"] = agent.name
    request.state.openkms_jwt_payload = payload
    request.state.audit_label = agent.name

    token = request.state.openkms_auth_token or ""

    runtime = runtime_config(kb, agent)
    request_body = ask_agent_body(
        kb=kb,
        question=body.question,
        conversation_history=body.conversation_history,
        access_token=token,
        session_id=body.session_id,
        agent_tools=agent_tools_for(agent),
        agent_config=runtime,
        # The author's base instruction; without it the qa-agent uses its built-in text.
        system_prompt=base_instruction_for(runtime),
        # Skill packages installed on this agent; the qa-agent fetches their text with its own service credentials.
        installed_skills=dict(agent.installed_skills or {}),
        skills_registry="workforce",
        web_search_connector_id=web_search_connector_id(agent),
        agent_name=agent.name,
        agent_description=agent.description,
        # What this agent may read. Sent with the request so a tool does not fetch it per call — and so its scope is
        # this agent's bindings rather than every model its owner can read.
        data_scope=await data_scope_for_agent(db, agent),
    )
    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(agent_kb_path(url, kb.id, "ask"), json=request_body)
            resp.raise_for_status()
            data = resp.json()
    except httpx.HTTPStatusError as e:
        logger.error("Workforce ask failed: %s %s", e.response.status_code, e.response.text[:200])
        raise agent_error(e) from e
    except httpx.HTTPError as e:
        logger.error("Workforce ask could not reach %s: %s", url, e)
        raise HTTPException(status_code=502, detail="Could not reach agent service") from e

    refused = data.get("refused") is True
    if refused and _queue_refusals(agent):
        refusal = data.get("refusal") or {}
        await open_issue(
            db,
            agent_id=agent.id,
            kind=ISSUE_REFUSAL,
            # A retried question is a new call, but the same case: the id keeps two retries from filling the queue.
            source_ref=f"ask:{body.question.strip()[:64]}:{refusal.get('reason', '')}",
            summary=excerpt(body.question) or "A question was refused",
            detail={
                "question": excerpt(body.question),
                "answer": excerpt(str(data.get("answer", "") or "")),
                "reason": refusal.get("reason"),
                "contact": refusal.get("contact"),
                "kb_id": kb.id,
            },
        )
        await db.commit()

    return WorkforceAskResponse(
        answer=str(data.get("answer", "") or ""),
        kb_id=kb.id,
        sources=list(data.get("sources") or []),
        grounding=data.get("grounding"),
        langfuse_trace_id=data.get("langfuse_trace_id"),
        warnings=list(data.get("warnings") or []),
        # Fail closed: an upstream that says nothing about verification has not verified anything. "Not
        # checked" is not "passed" — the qa-agent sends False unless the answer passed an enforced policy.
        verified=data.get("verified") is True,
        refused=data.get("refused") is True,
        refusal=data.get("refusal"),
        prompt_version=data.get("prompt_version"),
        model=data.get("model"),
    )


def _queue_refusals(agent: WorkforceAgent) -> bool:
    """Whether this agent's refusals go into the queue. On unless the author turned it off.

    On by default because a fresh agent refuses a lot and most of those refusals are wrong — that is what a person
    needs to look at. Once an agent has settled, the same setting is how the noise stops.
    """
    policy = (agent.agent_config or {}).get("answer_policy") or {}
    return policy.get("queue_refusals", True) is not False


@router.get("/operations/usage", response_model=WorkforceAgentUsageResponse)
async def agent_usage(request: Request, db: AsyncSession = Depends(get_db)):
    """How the fleet is being used: calls and failures over the window, votes all-time.

    Separate from `/agents` on purpose. The numbers come from the audit trail, so computing them on every browse of the
    list made the list pay for a question it does not ask; this runs when someone opens the usage view.
    """
    sub, _ = _principal(request)
    q = select(WorkforceAgent.id, WorkforceAgent.name, WorkforceAgent.status).where(
        WorkforceAgent.status.in_((AGENT_STATUS_ACTIVE, AGENT_STATUS_PAUSED))
    )
    if not jwt_payload_is_admin(request.state.openkms_jwt_payload):
        q = q.where(WorkforceAgent.owner_sub == sub)
    rows = (await db.execute(q.order_by(WorkforceAgent.name))).all()
    usage = await usage_by_agent(db, [str(row[0]) for row in rows])
    return WorkforceAgentUsageResponse(
        items=[
            WorkforceAgentUsage(
                agent_id=agent_id,
                agent_name=name or "",
                status=status,
                **{k: v for k, v in usage.get(agent_id, empty_usage()).items()},
            )
            for agent_id, name, status in ((str(r[0]), r[1], r[2]) for r in rows)
        ],
        activity_window_days=ACTIVITY_WINDOW_DAYS,
    )


@router.get("/issues", response_model=WorkforceIssueListResponse)
async def list_issues(
    request: Request,
    status: str = Query(default=ISSUE_OPEN),
    kind: str | None = None,
    agent_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    """The queue: what needs a person, newest first, with the counts the filter needs."""
    sub, _ = _principal(request)
    is_admin = jwt_payload_is_admin(request.state.openkms_jwt_payload)
    scope = [] if is_admin else [WorkforceAgent.owner_sub == sub]

    q = (
        select(WorkforceIssue, WorkforceAgent.name)
        .join(WorkforceAgent, WorkforceAgent.id == WorkforceIssue.agent_id)
        .where(*scope)
    )
    count_rows = (
        await db.execute(
            select(WorkforceIssue.status, func.count())
            .join(WorkforceAgent, WorkforceAgent.id == WorkforceIssue.agent_id)
            .where(*scope)
            .group_by(WorkforceIssue.status)
        )
    ).all()
    counts = {str(s): int(n) for s, n in count_rows}

    filters = list(scope)
    if status != "all":
        filters.append(WorkforceIssue.status == status)
    if kind:
        filters.append(WorkforceIssue.kind == kind)
    if agent_id:
        filters.append(WorkforceIssue.agent_id == agent_id)
    total = int(
        (
            await db.execute(
                select(func.count()).select_from(WorkforceIssue).join(
                    WorkforceAgent, WorkforceAgent.id == WorkforceIssue.agent_id
                ).where(*filters)
            )
        ).scalar_one()
    )
    rows = (
        await db.execute(
            q.where(*filters)
            .order_by(WorkforceIssue.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
    ).all()
    return WorkforceIssueListResponse(
        items=[
            WorkforceIssueResponse(
                id=row.id,
                agent_id=row.agent_id,
                agent_name=name or "",
                kind=row.kind,
                severity=row.severity,
                summary=row.summary,
                detail=dict(row.detail) if isinstance(row.detail, dict) else None,
                status=row.status,
                resolution=row.resolution,
                resolved_by=row.resolved_by,
                resolved_at=row.resolved_at,
                created_at=row.created_at,
            )
            for row, name in rows
        ],
        total=total,
        counts=counts,
    )


@router.patch("/issues/{issue_id}", response_model=WorkforceIssueResponse)
async def update_issue(
    issue_id: str,
    body: WorkforceIssueUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Close an item. `resolved` needs a sentence: what was done, not just that something was."""
    sub, name = _principal(request)
    row = await db.get(WorkforceIssue, issue_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Issue not found")
    agent = await require_agent(
        db,
        row.agent_id,
        viewer_sub=sub,
        is_admin=jwt_payload_is_admin(request.state.openkms_jwt_payload),
    )
    if not apply_status(row, status=body.status, resolution=body.resolution, resolved_by=name or sub):
        raise HTTPException(
            status_code=400,
            detail="Resolving an issue needs a resolution: what was done about it",
        )
    await db.commit()
    await db.refresh(row)
    return WorkforceIssueResponse(
        id=row.id,
        agent_id=row.agent_id,
        agent_name=agent.name,
        kind=row.kind,
        severity=row.severity,
        summary=row.summary,
        detail=dict(row.detail) if isinstance(row.detail, dict) else None,
        status=row.status,
        resolution=row.resolution,
        resolved_by=row.resolved_by,
        resolved_at=row.resolved_at,
        created_at=row.created_at,
    )


# --- Compatibility helper used by the knowledge-base API ---


async def ensure_default_agent(
    db: AsyncSession, *, kb: KnowledgeBase, owner_sub: str, owner_name: str | None
) -> WorkforceAgent:
    """Create (or find) the agent a knowledge base's own Q&A resolves.

    The behaviour is seeded from the knowledge base so the answers it already gave are the agent's starting
    point. The **description is not**: a corpus's blurb says what is known, and copying it here made every
    default agent read like a document collection rather than a service. It starts empty, for someone to say
    who this employee answers and for whom.
    """
    existing = await default_agent_for_kb(db, kb.id)
    if existing is not None:
        return existing
    agent = WorkforceAgent(
        id=str(uuid.uuid4()),
        name=kb.name,
        description=None,
        owner_sub=owner_sub,
        owner_name=owner_name,
        status=AGENT_STATUS_ACTIVE,
        # kb.agent_skills 是 Agent Project 注册表的 id 列表（list[str]），
        # installed_skills 是 Workforce 注册表的 {skill_id: version}，两者不通。
        # 行为由 agent_config 继承；技能在 Workforce 里安装。
        agent_config=agent_config_payload(kb.agent_config),
        origin_knowledge_base_id=kb.id,
    )
    db.add(agent)
    await db.flush()
    db.add(
        WorkforceAgentKB(
            id=str(uuid.uuid4()),
            agent_id=agent.id,
            knowledge_base_id=kb.id,
            label=None,
            priority=0,
        )
    )
    await db.flush()
    return agent




async def _queue_negative_feedback(
    db: AsyncSession,
    *,
    agent_id: str,
    feedback: WorkforceAnswerFeedback,
    conversation_id: str | None,
    voter: str,
) -> None:
    """Turn one 👎 into a queue item, with enough context to judge it without opening the conversation."""
    answer = await db.get(AgentMessage, feedback.message_id)
    question_text = ""
    if answer is not None and conversation_id:
        previous = (
            await db.execute(
                select(AgentMessage)
                .where(
                    AgentMessage.conversation_id == conversation_id,
                    AgentMessage.role == "user",
                    AgentMessage.created_at <= answer.created_at,
                )
                .order_by(AgentMessage.created_at.desc())
                .limit(1)
            )
        ).scalars().first()
        if previous is not None:
            question_text = previous.content
    await open_issue(
        db,
        agent_id=agent_id,
        kind=ISSUE_NEGATIVE_FEEDBACK,
        source_ref=f"feedback:{feedback.id}",
        summary=excerpt(question_text) or "A reader marked an answer as bad",
        detail={
            "question": excerpt(question_text),
            "answer": excerpt(answer.content if answer is not None else ""),
            "message_id": feedback.message_id,
            "conversation_id": conversation_id,
            "voter": voter,
        },
    )


@router.post("/agents/{agent_id}/feedback", response_model=WorkforceFeedbackResponse)
async def record_feedback(
    agent_id: str,
    body: WorkforceFeedbackRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """Record, change, or withdraw one reader's verdict on one answer.

    Signed-in only: a vote is a person's opinion, and a service credential acts for its owner — the owner's own
    chat screen is the one place these are cast today.
    """
    await _scoped(db, request, agent_id, write=True)
    sub, name = _principal(request)
    existing = (
        await db.execute(
            select(WorkforceAnswerFeedback).where(
                WorkforceAnswerFeedback.message_id == body.message_id,
                WorkforceAnswerFeedback.actor_sub == sub,
            )
        )
    ).scalars().first()
    if body.vote is None:
        if existing is not None:
            # Withdrawing a 👎 withdraws the case it opened: leaving an item queued for a verdict nobody holds any more
            # would send someone to fix an answer the reader has already accepted.
            await close_for_source(
                db,
                source_ref=f"feedback:{existing.id}",
                kind=ISSUE_NEGATIVE_FEEDBACK,
                resolution="vote withdrawn",
            )
            await db.delete(existing)
            await db.commit()
        return WorkforceFeedbackResponse(message_id=body.message_id, vote=None)
    if existing is None:
        existing = WorkforceAnswerFeedback(
            id=str(uuid.uuid4()),
            agent_id=agent_id,
            conversation_id=body.conversation_id,
            message_id=body.message_id,
            vote=body.vote,
            actor_sub=sub,
            actor_name=name,
        )
        db.add(existing)
        await db.flush()
    else:
        existing.vote = body.vote
        if body.conversation_id:
            existing.conversation_id = body.conversation_id
        await db.flush()

    source_ref = f"feedback:{existing.id}"
    if body.vote == "down":
        await _queue_negative_feedback(
            db,
            agent_id=agent_id,
            feedback=existing,
            conversation_id=body.conversation_id,
            voter=name or sub,
        )
    else:
        await close_for_source(
            db,
            source_ref=source_ref,
            kind=ISSUE_NEGATIVE_FEEDBACK,
            resolution="vote withdrawn" if body.vote is None else "vote changed to 👎-free",
        )
    await db.commit()
    return WorkforceFeedbackResponse(message_id=body.message_id, vote=body.vote)
