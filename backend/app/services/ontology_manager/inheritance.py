"""Which types a choice of type actually means: the type and everything under it.

One query, one place. The object list, a rule's scope and the type tree all ask "and its subtypes?" —
each of them re-deriving it with a recursive CTE would be three copies of one idea, and the copies would
disagree the first time one of them forgets a hop.

No cache: object types are dozens, not thousands, and a stale hierarchy is a worse bug than a query.
If that changes, the cache key is already obvious — `max(updated_at)` over the parent table.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.object_type import ObjectType
from app.models.object_type_parent import ObjectTypeParent

#: A hierarchy deeper than this is a modelling accident, not an organisation chart. Also bounds the walk.
MAX_DEPTH = 5


class InheritanceError(ValueError):
    """The requested edge would break the hierarchy; the message says which edge and why."""


async def descendant_ids(db: AsyncSession, type_id: str) -> list[str]:
    """Every type under ``type_id``, excluding itself, nearest first."""
    rows = await db.execute(
        text(
            """
            WITH RECURSIVE down(id, depth) AS (
                -- Seed: the types that name this one as their parent. Walking the other way
                -- (`WHERE type_id = :root`) returns the root's own parents, which is the inverted bug
                -- this comment exists to prevent.
                SELECT type_id, 1 FROM object_type_parents WHERE parent_id = :root
                UNION
                SELECT p.type_id, down.depth + 1
                FROM object_type_parents p JOIN down ON p.parent_id = down.id
                WHERE down.depth < :max_depth
            )
            SELECT id FROM down ORDER BY depth
            """
        ),
        {"root": type_id, "max_depth": MAX_DEPTH},
    )
    return [row[0] for row in rows]


async def ancestor_ids(db: AsyncSession, type_id: str) -> list[str]:
    """Every type ``type_id`` is a kind of, nearest first."""
    rows = await db.execute(
        text(
            """
            WITH RECURSIVE up(id, depth) AS (
                SELECT parent_id, 1 FROM object_type_parents WHERE type_id = :leaf
                UNION
                SELECT p.parent_id, up.depth + 1
                FROM object_type_parents p JOIN up ON p.type_id = up.id
                WHERE up.depth < :max_depth
            )
            SELECT id FROM up ORDER BY depth
            """
        ),
        {"leaf": type_id, "max_depth": MAX_DEPTH},
    )
    return [row[0] for row in rows]


async def expanded_type_ids(
    db: AsyncSession, type_id: str, *, include_self: bool = True
) -> list[str]:
    """The type plus its descendants — what "choose this type" means."""
    ids = await descendant_ids(db, type_id)
    return ([type_id] if include_self else []) + ids


async def expanded_labels(db: AsyncSession, type_id: str) -> list[str]:
    """The Neo4j labels to match for ``type_id``, its own first."""
    from app.services.ontology_manager.object_neo4j_store import object_label

    ids = await expanded_type_ids(db, type_id)
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(ids)))).scalars()
    by_id = {row.id: row for row in rows}
    ordered = [by_id[i] for i in ids if i in by_id]
    labels: list[str] = []
    for obj_type in ordered:
        label = object_label(obj_type)
        if label not in labels:
            labels.append(label)
    return labels


async def parents_of(db: AsyncSession, type_id: str) -> list[ObjectType]:
    parent_ids = (
        await db.execute(select(ObjectTypeParent.parent_id).where(ObjectTypeParent.type_id == type_id))
    ).scalars()
    ids = list(parent_ids)
    if not ids:
        return []
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(ids)))).scalars()
    by_id = {row.id: row for row in rows}
    return [by_id[i] for i in ids if i in by_id]


async def children_of(db: AsyncSession, type_id: str) -> list[ObjectType]:
    child_ids = (
        await db.execute(select(ObjectTypeParent.type_id).where(ObjectTypeParent.parent_id == type_id))
    ).scalars()
    ids = list(child_ids)
    if not ids:
        return []
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(ids)))).scalars()
    by_id = {row.id: row for row in rows}
    return [by_id[i] for i in ids if i in by_id]


async def _assert_no_cycle(db: AsyncSession, type_id: str, parent_id: str) -> None:
    """A parent may not be this type, a descendant of it, or reachable from it."""
    if type_id == parent_id:
        raise InheritanceError("a type cannot be its own parent")
    descendants = await descendant_ids(db, type_id)
    if parent_id in descendants:
        raise InheritanceError("that type already inherits from this one")
    ancestors = await ancestor_ids(db, parent_id)
    if type_id in ancestors:
        raise InheritanceError("that type is already below this one")
    if len(ancestors) >= MAX_DEPTH:
        raise InheritanceError(f"a hierarchy may be at most {MAX_DEPTH} levels deep")


async def set_parents(db: AsyncSession, type_id: str, parent_ids: Iterable[str]) -> list[ObjectType]:
    """Replace this type's parents. Idempotent: sending the same list twice changes nothing."""
    targets = [pid for pid in dict.fromkeys(parent_ids) if pid]
    existing = {row.id for row in await parents_of(db, type_id)}
    wanted = set(targets)

    missing = wanted - existing
    if missing:
        found = (await db.execute(select(ObjectType.id).where(ObjectType.id.in_(missing)))).scalars()
        unknown = wanted - set(found)
        if unknown:
            raise InheritanceError(f"unknown parent type: {', '.join(sorted(unknown))}")
        for parent_id in sorted(missing):
            await _assert_no_cycle(db, type_id, parent_id)
            db.add(ObjectTypeParent(type_id=type_id, parent_id=parent_id))

    for parent_id in existing - wanted:
        row = await db.get(ObjectTypeParent, {"type_id": type_id, "parent_id": parent_id})
        if row is not None:
            await db.delete(row)

    await db.flush()
    return await parents_of(db, type_id)


async def family_names(db: AsyncSession, type_ids: Sequence[str]) -> dict[str, str]:
    """``id → name`` for a set of parents/children, so a response can be read without a second call."""
    if not type_ids:
        return {}
    rows = (await db.execute(select(ObjectType).where(ObjectType.id.in_(list(type_ids))))).scalars()
    return {row.id: row.name for row in rows}
