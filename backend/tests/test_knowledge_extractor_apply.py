"""Apply/revert integration tests for Knowledge Extractor (database-backed, graph calls stubbed)."""

from __future__ import annotations

import uuid
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from sqlalchemy import text

from app.database import async_session_maker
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
from app.models.ontology_function import OntologyActionLog, OntologyActionType
from app.services.knowledge_extractor import apply as apply_module
from app.services.knowledge_extractor import checks as checks_module


@pytest_asyncio.fixture(autouse=True)
async def _fresh_pool():
    yield
    from app.database import engine

    await engine.dispose()


@pytest_asyncio.fixture
async def graph_stub(monkeypatch):
    """No Neo4j: reads return None (falling back to queue rows) and syncs are no-ops."""
    monkeypatch.setattr(checks_module, "fetch_object_from_neo4j", AsyncMock(return_value=None))
    monkeypatch.setattr(apply_module, "fetch_object_from_neo4j", AsyncMock(return_value=None))
    monkeypatch.setattr(apply_module, "sync_queue_ids_to_neo4j", AsyncMock())
    monkeypatch.setattr(apply_module, "sync_link_instances_to_neo4j", AsyncMock())
    monkeypatch.setattr(apply_module, "sync_edit_apply_result_to_neo4j", AsyncMock())
    from app.services.function_editor import execution_service

    monkeypatch.setattr(execution_service, "sync_edit_apply_result_to_neo4j", AsyncMock())
    return monkeypatch


def _suffix() -> str:
    return uuid.uuid4().hex[:8]


async def _make_type(db, name: str, *, properties: list[dict] | None = None) -> ObjectType:
    s = _suffix()
    ot = ObjectType(
        id=f"ot-ke-{s}",
        name=f"{name}-{s}",
        api_name=f"{name}_{s}",
        neo4j_label=f"KE_{s}",
        properties=properties
        or [{"name": "code", "type": "string"}, {"name": "title", "type": "string"}],
        key_properties=["code"],
    )
    db.add(ot)
    await db.flush()
    return ot


async def _make_run(db, mapping: dict, *, source_id: str = "doc-test") -> tuple[KnowledgeExtractorRun, KnowledgeExtractorRunItem]:
    run = KnowledgeExtractorRun(
        id=uuid.uuid4().hex,
        profile_id=None,
        profile_name="test profile",
        profile_version=1,
        mapping_snapshot=mapping,
        status="ready",
        scope={"mode": "all"},
        counts={},
        usage={},
    )
    db.add(run)
    await db.flush()
    item = KnowledgeExtractorRunItem(
        id=uuid.uuid4().hex,
        run_id=run.id,
        source_kind="document",
        source_id=source_id,
        title="test doc",
        status="done",
    )
    db.add(item)
    await db.flush()
    return run, item


async def _cleanup(*, run_id=None, object_ids=(), type_ids=(), action_type_ids=(), link_type_ids=()):
    async with async_session_maker() as db:
        if run_id:
            await db.execute(
                text("DELETE FROM knowledge_extractor_sources WHERE run_id = :r"), {"r": run_id}
            )
            await db.execute(
                text("DELETE FROM knowledge_extractor_candidates WHERE run_id = :r"), {"r": run_id}
            )
            await db.execute(
                text("DELETE FROM knowledge_extractor_run_items WHERE run_id = :r"), {"r": run_id}
            )
            await db.execute(
                text("DELETE FROM knowledge_extractor_runs WHERE id = :r"), {"r": run_id}
            )
        if object_ids:
            await db.execute(
                text("DELETE FROM object_instances WHERE id = ANY(:ids)"), {"ids": list(object_ids)}
            )
        if action_type_ids:
            await db.execute(
                text("DELETE FROM ontology_action_log WHERE action_type_id = ANY(:ids)"),
                {"ids": list(action_type_ids)},
            )
            await db.execute(
                text("DELETE FROM ontology_action_types WHERE id = ANY(:ids)"),
                {"ids": list(action_type_ids)},
            )
        if link_type_ids:
            await db.execute(
                text("DELETE FROM link_instances WHERE link_type_id = ANY(:ids)"),
                {"ids": list(link_type_ids)},
            )
            await db.execute(
                text("DELETE FROM link_types WHERE id = ANY(:ids)"), {"ids": list(link_type_ids)}
            )
        if type_ids:
            await db.execute(
                text("DELETE FROM object_types WHERE id = ANY(:ids)"), {"ids": list(type_ids)}
            )
        await db.commit()


@pytest_asyncio.fixture
async def temp_objects():
    created: dict[str, list[str]] = {
        "run_ids": [],
        "object_ids": [],
        "type_ids": [],
        "action_type_ids": [],
        "link_type_ids": [],
    }
    yield created
    async with async_session_maker() as cleanup_db:
        for rid in created["run_ids"]:
            await cleanup_db.execute(text("DELETE FROM knowledge_extractor_sources WHERE run_id = :r"), {"r": rid})
            await cleanup_db.execute(text("DELETE FROM knowledge_extractor_candidates WHERE run_id = :r"), {"r": rid})
            await cleanup_db.execute(text("DELETE FROM knowledge_extractor_run_items WHERE run_id = :r"), {"r": rid})
            await cleanup_db.execute(text("DELETE FROM knowledge_extractor_runs WHERE id = :r"), {"r": rid})
        await cleanup_db.commit()
    await _cleanup(
        object_ids=created["object_ids"],
        type_ids=created["type_ids"],
        action_type_ids=created["action_type_ids"],
        link_type_ids=created["link_type_ids"],
    )


@pytest_asyncio.fixture
async def db():
    async with async_session_maker() as session:
        yield session


@pytest_asyncio.fixture
async def graph_reads_present(monkeypatch):
    """`fetch_object_from_neo4j` reports existing objects (for link endpoint checks)."""
    monkeypatch.setattr(checks_module, "fetch_object_from_neo4j", AsyncMock(return_value={"code": "x"}))
    monkeypatch.setattr(apply_module, "fetch_object_from_neo4j", AsyncMock(return_value={"code": "x"}))
    monkeypatch.setattr(apply_module, "sync_queue_ids_to_neo4j", AsyncMock())
    monkeypatch.setattr(apply_module, "sync_link_instances_to_neo4j", AsyncMock())
    monkeypatch.setattr(apply_module, "sync_edit_apply_result_to_neo4j", AsyncMock())
    from app.services.function_editor import execution_service

    monkeypatch.setattr(execution_service, "sync_edit_apply_result_to_neo4j", AsyncMock())


@pytest.mark.asyncio
async def test_object_candidate_applies_and_reverts(db, graph_stub, temp_objects):
    ot = await _make_type(db, "KEObject")
    temp_objects["type_ids"].append(ot.id)
    mapping = {
        "objects": [
            {
                "object_type_id": ot.id,
                "create": True,
                "properties": {"code": {"from": "text"}, "title": {"from": "text"}},
            }
        ],
        "links": [],
        "actions": [],
    }
    run, item = await _make_run(db, mapping)
    temp_objects["run_ids"].append(run.id)
    cand = KnowledgeExtractorCandidate(
        id=uuid.uuid4().hex,
        run_id=run.id,
        run_item_id=item.id,
        kind="object",
        type_id=ot.id,
        data={"properties": {"code": "C-1", "title": "First"}, "conflicts": []},
        key_value="C-1",
        evidence={"quote": "C-1 First", "start": 0, "end": 9},
        checks=[],
        source="model",
        status="accepted",
        decision={"action": "accept", "override": False},
        history=[],
    )
    db.add(cand)
    await db.commit()

    result = await apply_module.apply_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert result["applied"] == [cand.id]
    await db.refresh(cand)
    assert cand.status == "applied"
    assert cand.result_object_id
    instance = await db.get(ObjectInstance, cand.result_object_id)
    assert instance is not None and instance.data["title"] == "First"
    source = (
        await db.execute(
            text("SELECT target_id FROM knowledge_extractor_sources WHERE candidate_id = :c"),
            {"c": cand.id},
        )
    ).first()
    assert source is not None and source[0] == instance.id

    reverted = await apply_module.revert_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert reverted["reverted"] == [cand.id]
    await db.refresh(cand)
    assert cand.status == "reverted"
    assert await db.get(ObjectInstance, instance.id) is None
    remaining = (
        await db.execute(
            text("SELECT id FROM knowledge_extractor_sources WHERE candidate_id = :c"),
            {"c": cand.id},
        )
    ).first()
    assert remaining is None
    assert run.status == "reverted"


@pytest.mark.asyncio
async def test_link_candidate_applies_and_reverts(db, graph_reads_present, temp_objects):
    source_ot = await _make_type(db, "KELinkSource")
    target_ot = await _make_type(db, "KELinkTarget")
    lt = LinkType(
        id=f"lt-ke-{_suffix()}",
        name=f"ke link {_suffix()}",
        api_name=f"ke_link_{_suffix()}",
        neo4j_rel_type=f"KE_LINK_{_suffix()}",
        source_object_type_id=source_ot.id,
        target_object_type_id=target_ot.id,
        cardinality="many-to-one",
    )
    db.add(lt)
    source_obj = ObjectInstance(id=str(uuid.uuid4()), object_type_id=source_ot.id, data={"code": "A"})
    target_obj = ObjectInstance(id=str(uuid.uuid4()), object_type_id=target_ot.id, data={"code": "B"})
    db.add_all([source_obj, target_obj])
    temp_objects["type_ids"].extend([source_ot.id, target_ot.id])
    temp_objects["link_type_ids"].append(lt.id)
    temp_objects["object_ids"].extend([source_obj.id, target_obj.id])
    await db.flush()

    mapping = {"objects": [], "links": [], "actions": []}
    run, item = await _make_run(db, mapping)
    temp_objects["run_ids"].append(run.id)
    cand = KnowledgeExtractorCandidate(
        id=uuid.uuid4().hex,
        run_id=run.id,
        run_item_id=item.id,
        kind="link",
        type_id=lt.id,
        data={},
        link_source_ref={"kind": "existing", "object_id": source_obj.id},
        link_target_ref={"kind": "existing", "object_id": target_obj.id},
        evidence={"quote": "A B", "start": 0, "end": 3},
        checks=[],
        source="model",
        status="accepted",
        decision={"action": "accept", "override": False},
        history=[],
    )
    db.add(cand)
    await db.commit()

    result = await apply_module.apply_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert result["applied"] == [cand.id], result["failed"]
    await db.refresh(cand)
    link = await db.get(LinkInstance, cand.result_object_id)
    assert link is not None
    assert link.source_object_id == source_obj.id and link.target_object_id == target_obj.id

    reverted = await apply_module.revert_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert reverted["reverted"] == [cand.id]
    assert await db.get(LinkInstance, link.id) is None


@pytest.mark.asyncio
async def test_modify_action_applies_and_revert_restores_before_values(db, graph_stub, temp_objects):
    ot = await _make_type(db, "KEActionType")
    instance = ObjectInstance(id=str(uuid.uuid4()), object_type_id=ot.id, data={"code": "C-1", "title": "old"})
    at = OntologyActionType(
        id=f"at-ke-{_suffix()}",
        api_name=f"ke_action_{_suffix()}",
        display_name="KE modify",
        object_type_id=ot.id,
        rule_type="object_modify",
        parameters={"fields": ["title"]},
    )
    db.add_all([instance, at])
    temp_objects["type_ids"].append(ot.id)
    temp_objects["action_type_ids"].append(at.id)
    temp_objects["object_ids"].append(instance.id)
    await db.flush()

    mapping = {
        "objects": [],
        "links": [],
        "actions": [
            {
                "action_type_id": at.id,
                "target": {"from": "match"},
                "params": {"title": {"from": "text"}},
            }
        ],
    }
    run, item = await _make_run(db, mapping)
    temp_objects["run_ids"].append(run.id)
    cand = KnowledgeExtractorCandidate(
        id=uuid.uuid4().hex,
        run_id=run.id,
        run_item_id=item.id,
        kind="action",
        type_id=at.id,
        data={"params": {"title": "new"}, "conflicts": []},
        action_target={"kind": "existing", "object_id": instance.id},
        before_values={"title": "old"},
        evidence={"quote": "new", "start": 0, "end": 3},
        checks=[],
        source="model",
        status="accepted",
        decision={"action": "accept", "override": False},
        history=[],
    )
    db.add(cand)
    await db.commit()

    result = await apply_module.apply_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert result["applied"] == [cand.id]
    await db.refresh(cand)
    assert cand.status == "applied" and cand.action_log_id
    await db.refresh(instance)
    assert instance.data["title"] == "new"
    log = await db.get(OntologyActionLog, cand.action_log_id)
    assert log is not None and log.action_type_id == at.id and instance.id in (log.object_id or "")

    reverted = await apply_module.revert_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert reverted["reverted"] == [cand.id]
    await db.refresh(instance)
    assert instance.data["title"] == "old"
    await db.refresh(cand)
    assert cand.status == "reverted"


@pytest.mark.asyncio
async def test_apply_rejects_when_accepted_candidate_has_blocking_issue(db, graph_stub, temp_objects):
    ot = await _make_type(db, "KEBlocked")
    temp_objects["type_ids"].append(ot.id)
    mapping = {
        "objects": [
            {
                "object_type_id": ot.id,
                "create": True,
                "properties": {"code": {"from": "text"}},
            }
        ],
        "links": [],
        "actions": [],
    }
    run, item = await _make_run(db, mapping)
    temp_objects["run_ids"].append(run.id)
    cand = KnowledgeExtractorCandidate(
        id=uuid.uuid4().hex,
        run_id=run.id,
        run_item_id=item.id,
        kind="object",
        type_id=ot.id,
        data={"properties": {"code": "C-9"}, "conflicts": []},
        key_value="C-9",
        evidence={"quote": "not in source", "start": None, "end": None},
        checks=[],
        source="model",
        status="accepted",
        decision={"action": "accept", "override": False},
        history=[],
    )
    db.add(cand)
    await db.commit()

    result = await apply_module.apply_run(
        db, run, actor_sub="u1", actor_name="Tester", actor_via="ui"
    )
    assert result["applied"] == [], result["failed"]
    assert result["failed"] and result["failed"][0]["candidate_id"] == cand.id
    await db.refresh(cand)
    assert cand.status == "accepted" and cand.apply_error
