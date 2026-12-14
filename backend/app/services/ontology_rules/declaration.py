"""A rule's output is a property of the type, not a secret in the graph.

If a rule writes `tier` and the type does not declare `tier`, the property is invisible where it
matters most: the Explorer's filter list is built from the declared properties, so nobody can filter
by the value the rule produced. So a `derive_property` rule declares its target on the scope type —
marked `derived: true`, which is also how the UI can say where the value comes from.

The declaration is *owned by the rule*: it is removed when the rule is deleted, and a rule refuses to
take over a property somebody declared by hand (that property may be written by an import, and a rule
would start overwriting it on the next evaluation).
"""

from __future__ import annotations

import json

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.object_type import ObjectType


class DeclarationError(ValueError):
    """The rule cannot own its target property; the message says why."""


def _properties(scope: ObjectType) -> list[dict]:
    return [p for p in (scope.properties or []) if isinstance(p, dict)]


def _write(scope: ObjectType, properties: list[dict]) -> None:
    # The column is JSONB; assigning a fresh list is what marks it dirty.
    scope.properties = properties


def ensure_derived_property(scope: ObjectType, name: str, rule_name: str) -> bool:
    """Declare ``name`` on ``scope`` as a derived property. Returns whether anything changed."""
    properties = _properties(scope)
    for prop in properties:
        if prop.get("name") != name:
            continue
        if not prop.get("derived"):
            raise DeclarationError(
                f"“{name}” already exists on “{scope.name}” and is not a derived property; "
                "pick another property name"
            )
        description = f"Derived by rule “{rule_name}”"
        if prop.get("description") == description:
            return False
        prop["description"] = description
        _write(scope, properties)
        return True
    properties.append(
        {
            "name": name,
            "type": "string",
            "required": False,
            "derived": True,
            "description": f"Derived by rule “{rule_name}”",
        }
    )
    _write(scope, properties)
    return True


def drop_derived_property(scope: ObjectType, name: str) -> bool:
    """Remove a declaration this feature added. A hand-declared property is left alone."""
    properties = _properties(scope)
    kept = [p for p in properties if not (p.get("name") == name and p.get("derived"))]
    if len(kept) == len(properties):
        return False
    _write(scope, kept)
    return True


async def sync_derived_declaration(
    db: AsyncSession,
    scope: ObjectType,
    *,
    target_property: str | None,
    rule_name: str,
    previous_property: str | None = None,
) -> None:
    """Apply the declaration for a rule that was just created or edited."""
    if previous_property and previous_property != target_property:
        drop_derived_property(scope, previous_property)
    if target_property:
        ensure_derived_property(scope, target_property, rule_name)
    await db.flush()
    # A cheap sanity check: the column must still round-trip as JSON.
    json.dumps(scope.properties or [])
