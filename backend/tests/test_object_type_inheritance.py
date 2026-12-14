"""The hierarchy a type stands for: the type and everything under it.

These are database tests (the walk is a recursive CTE), so they use the session fixture the rest of the
API tests use. The three refusals matter as much as the expansion: a cycle, a self-parent, and a
hierarchy deep enough to be a modelling accident.
"""

from __future__ import annotations

import uuid

import pytest
import pytest_asyncio
from sqlalchemy import text

from app.database import async_session_maker
from app.models.object_type import ObjectType
from app.services.ontology_manager.inheritance import (
    MAX_DEPTH,
    InheritanceError,
    ancestor_ids,
    children_of,
    descendant_ids,
    expanded_labels,
    expanded_type_ids,
    parents_of,
    set_parents,
)


def _type(name: str) -> ObjectType:
    suffix = uuid.uuid4().hex[:8]
    return ObjectType(id=f"ot-{suffix}", name=f"{name}-{suffix}", neo4j_label=f"L{suffix}", properties=[])


@pytest_asyncio.fixture(autouse=True)
async def _fresh_pool():
    """Pooled connections belong to the loop that opened them; pytest-asyncio gives each test a new one."""
    yield
    from app.database import engine

    await engine.dispose()


@pytest_asyncio.fixture
async def hierarchy():
    """``root`` ← ``mid`` ← ``leaf``, cleaned up afterwards."""
    async with async_session_maker() as db:
        root, mid, leaf = _type("root"), _type("mid"), _type("leaf")
        db.add_all([root, mid, leaf])
        await db.flush()
        await set_parents(db, mid.id, [root.id])
        await set_parents(db, leaf.id, [mid.id])
        await db.commit()
        yield db, root, mid, leaf
        await db.execute(
            text("DELETE FROM object_type_parents WHERE type_id = ANY(:ids)"),
            {"ids": [mid.id, leaf.id]},
        )
        await db.execute(
            text("DELETE FROM object_types WHERE id = ANY(:ids)"),
            {"ids": [root.id, mid.id, leaf.id]},
        )
        await db.commit()


@pytest.mark.asyncio
async def test_a_choice_of_type_means_everything_under_it(hierarchy):
    db, root, mid, leaf = hierarchy
    assert await descendant_ids(db, root.id) == [mid.id, leaf.id]
    assert await expanded_type_ids(db, root.id) == [root.id, mid.id, leaf.id]
    assert await ancestor_ids(db, leaf.id) == [mid.id, root.id]


@pytest.mark.asyncio
async def test_labels_follow_the_same_order(hierarchy):
    db, root, mid, leaf = hierarchy
    assert await expanded_labels(db, root.id) == [root.neo4j_label, mid.neo4j_label, leaf.neo4j_label]


@pytest.mark.asyncio
async def test_parents_and_children_are_named(hierarchy):
    db, root, mid, leaf = hierarchy
    assert [t.id for t in await parents_of(db, mid.id)] == [root.id]
    assert [t.id for t in await children_of(db, root.id)] == [mid.id]
    assert await parents_of(db, root.id) == []


@pytest.mark.asyncio
async def test_replacing_parents_is_idempotent(hierarchy):
    db, root, mid, leaf = hierarchy
    assert [t.id for t in await set_parents(db, leaf.id, [root.id])] == [root.id]
    # Sending the same list again touches nothing.
    assert [t.id for t in await set_parents(db, leaf.id, [root.id])] == [root.id]
    assert await ancestor_ids(db, leaf.id) == [root.id]


@pytest.mark.asyncio
async def test_clearing_parents_detaches(hierarchy):
    db, root, mid, leaf = hierarchy
    assert await set_parents(db, leaf.id, []) == []
    assert await descendant_ids(db, root.id) == [mid.id]


@pytest.mark.asyncio
async def test_a_type_cannot_be_its_own_parent(hierarchy):
    db, root, _mid, _leaf = hierarchy
    with pytest.raises(InheritanceError) as excinfo:
        await set_parents(db, root.id, [root.id])
    assert "its own parent" in str(excinfo.value)


@pytest.mark.asyncio
async def test_a_cycle_is_refused_from_both_directions(hierarchy):
    db, root, mid, leaf = hierarchy
    with pytest.raises(InheritanceError) as excinfo:
        await set_parents(db, root.id, [leaf.id])
    assert "inherits from this one" in str(excinfo.value)
    with pytest.raises(InheritanceError) as excinfo:
        await set_parents(db, mid.id, [leaf.id])
    assert "inherits from this one" in str(excinfo.value)


@pytest.mark.asyncio
async def test_an_unknown_parent_is_refused(hierarchy):
    db, _root, mid, _leaf = hierarchy
    with pytest.raises(InheritanceError) as excinfo:
        await set_parents(db, mid.id, ["ot-does-not-exist"])
    assert "unknown parent type" in str(excinfo.value)


@pytest.mark.asyncio
async def test_the_depth_limit_is_enforced():
    """A chain of MAX_DEPTH links is allowed; one more level is refused."""
    async with async_session_maker() as db:
        chain = [_type(f"deep{i}") for i in range(MAX_DEPTH + 1)]  # MAX_DEPTH edges between them
        extra = _type("too-deep")
        db.add_all([*chain, extra])
        await db.flush()
        ids = [t.id for t in [*chain, extra]]
        try:
            for upper, lower in zip(chain, chain[1:], strict=False):
                await set_parents(db, lower.id, [upper.id])
            assert len(await ancestor_ids(db, chain[-1].id)) == MAX_DEPTH
            with pytest.raises(InheritanceError) as excinfo:
                await set_parents(db, extra.id, [chain[-1].id])
            assert str(MAX_DEPTH) in str(excinfo.value)
        finally:
            await db.execute(
                text("DELETE FROM object_type_parents WHERE type_id = ANY(:ids)"),
                {"ids": ids},
            )
            await db.execute(text("DELETE FROM object_types WHERE id = ANY(:ids)"), {"ids": ids})
            await db.commit()
