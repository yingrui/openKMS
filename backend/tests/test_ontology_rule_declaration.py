"""A rule's output has to be declared on the type, or the Explorer cannot filter by it.

The filter list is built from the declared properties, so a derived value that only exists on the nodes
is invisible exactly where a reader would use it. These tests pin the three outcomes: declared, refused
(when the name is somebody else's), and removed (when the rule goes away).
"""

from __future__ import annotations

import pytest

from app.models.object_type import ObjectType
from app.services.ontology_rules.declaration import (
    DeclarationError,
    drop_derived_property,
    ensure_derived_property,
)


def _type(properties=None) -> ObjectType:
    return ObjectType(id="ot-1", name="Transaction", properties=properties or [])


def test_a_new_rule_declares_its_property_as_derived():
    scope = _type([{"name": "shares", "type": "integer", "required": True}])
    assert ensure_derived_property(scope, "tier", "高价值组合") is True
    tier = [p for p in scope.properties if p["name"] == "tier"][0]
    assert tier["derived"] is True
    assert tier["required"] is False
    assert "高价值组合" in tier["description"]
    # The hand-declared property is untouched.
    assert [p for p in scope.properties if p["name"] == "shares"][0]["required"] is True


def test_declaring_twice_is_idempotent_and_updates_the_description():
    scope = _type()
    ensure_derived_property(scope, "tier", "旧名字")
    assert ensure_derived_property(scope, "tier", "旧名字") is False
    assert ensure_derived_property(scope, "tier", "新名字") is True
    assert len([p for p in scope.properties if p["name"] == "tier"]) == 1
    assert "新名字" in [p for p in scope.properties if p["name"] == "tier"][0]["description"]


def test_a_hand_declared_property_is_not_taken_over():
    # The rule would start overwriting a value that an import writes — refuse at save time instead.
    scope = _type([{"name": "tier", "type": "string", "required": False}])
    with pytest.raises(DeclarationError) as excinfo:
        ensure_derived_property(scope, "tier", "高价值组合")
    assert "already exists" in str(excinfo.value)


def test_removing_a_rule_removes_its_declaration_only():
    scope = _type(
        [
            {"name": "shares", "type": "integer", "required": True},
            {"name": "tier", "type": "string", "required": False, "derived": True},
        ]
    )
    assert drop_derived_property(scope, "tier") is True
    assert [p["name"] for p in scope.properties] == ["shares"]


def test_removing_leaves_a_hand_declared_property_alone():
    scope = _type([{"name": "tier", "type": "string", "required": False}])
    assert drop_derived_property(scope, "tier") is False
    assert [p["name"] for p in scope.properties] == ["tier"]
