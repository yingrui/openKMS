"""Which properties a keyword search looks in.

Searching every field of every node is both slow and wrong: `CONTAINS toString(n[k])` over all keys cannot use an index,
and a type whose `area` column says 深圳 answers "深圳" with 5,597 stocks. A type therefore declares what is worth
searching; the display property and the key are always included, because finding an object by its name or its id is the
point of the box.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link_type import LinkType
from app.models.object_type import ObjectType
from app.services.ontology.object_neo4j_store import resolve_id_properties


def searchable_properties(obj_type: Any) -> list[str]:
    """The properties a search of this type looks in: declared ones, the display property, and the key."""
    declared = [
        str(name).strip()
        for name in (getattr(obj_type, "search_properties", None) or [])
        if str(name).strip()
    ]
    key = getattr(obj_type, "key_properties", None) or []
    ordered = [*declared, getattr(obj_type, "display_property", None), *key]
    out: list[str] = []
    for name in ordered:
        if isinstance(name, str) and name and name not in out:
            out.append(name)
    return out or resolve_id_properties(obj_type)


async def linked_search_properties(
    db: AsyncSession, obj_type: Any
) -> dict[str, list[str]]:
    """`link → the properties a one-hop search may look at on the other side`.

    One hop is in the search because a line's only text is a uuid: "深圳" must find the lines whose distributor is in
    深圳. Which fields that hop looks at is the neighbour's own decision, exactly as it is for the type itself.
    """
    links = (
        (
            await db.execute(
                select(LinkType).where(
                    or_(
                        LinkType.source_object_type_id == obj_type.id,
                        LinkType.target_object_type_id == obj_type.id,
                    )
                )
            )
        )
        .scalars()
        .all()
    )
    other_ids = {link.target_object_type_id for link in links} | {
        link.source_object_type_id for link in links
    }
    others = {
        row.id: row
        for row in (
            await db.execute(select(ObjectType).where(ObjectType.id.in_(other_ids)))
        )
        .scalars()
        .all()
    }
    out: dict[str, list[str]] = {}
    for link in links:
        other_id = (
            link.target_object_type_id
            if link.source_object_type_id == obj_type.id
            else link.source_object_type_id
        )
        other = others.get(other_id)
        if other is None:
            continue
        props = searchable_properties(other)
        for key in (link.api_name, link.id):
            if key:
                out[key] = props
    return out
