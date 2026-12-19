"""Graph-preserving serialization for POST /api/ontology/explore (see ontology_explore._serialize_val).

The canvas cannot infer which node is which from column order: the API has to return the element id, the label and
the relationship type. These tests pin the shape without needing a Neo4j server (duck-typed stubs).
"""

from datetime import datetime

from app.api.ontology_explore import _serialize_val


class FakeNode:
    def __init__(self, element_id, labels, props):
        self.element_id = element_id
        self.labels = set(labels)
        self._props = props

    def keys(self):
        return self._props.keys()

    def __getitem__(self, key):
        return self._props[key]


class FakeRel:
    def __init__(self, element_id, rel_type, start, end, props=None):
        self.element_id = element_id
        self.type = rel_type
        self.start_node = start
        self.end_node = end
        self._props = props or {}

    def keys(self):
        return self._props.keys()

    def __getitem__(self, key):
        return self._props[key]


class FakePath:
    def __init__(self, nodes, relationships):
        self.nodes = nodes
        self.relationships = relationships


def test_a_node_keeps_its_element_id_and_labels():
    a = FakeNode("4:abc:1", ["allocationLine"], {"id": "x", "allocated_qty": 42})
    assert _serialize_val(a) == {
        "_id": "4:abc:1",
        "_labels": ["allocationLine"],
        "id": "x",
        "allocated_qty": 42,
    }


def test_labels_are_sorted_for_a_stable_payload():
    a = FakeNode("4:1", ["Beta", "Alpha"], {})
    assert _serialize_val(a)["_labels"] == ["Alpha", "Beta"]


def test_a_relationship_keeps_its_type_and_both_ends():
    a = FakeNode("4:1", ["allocationLine"], {})
    b = FakeNode("4:2", ["AllocationScenario"], {})
    r = FakeRel("5:1", "lineOfScenario", a, b)
    assert _serialize_val(r) == {
        "_id": "5:1",
        "_type": "lineOfScenario",
        "_start": "4:1",
        "_end": "4:2",
    }


def test_a_path_carries_its_nodes_and_relationships():
    a = FakeNode("4:1", ["allocationLine"], {})
    b = FakeNode("4:2", ["AllocationScenario"], {})
    r = FakeRel("5:1", "lineOfScenario", a, b)
    out = _serialize_val(FakePath([a, b], [r]))
    assert [n["_id"] for n in out["_nodes"]] == ["4:1", "4:2"]
    assert [r["_type"] for r in out["_relationships"]] == ["lineOfScenario"]


def test_plain_values_are_unchanged():
    assert _serialize_val(None) is None
    assert _serialize_val("text") == "text"
    assert _serialize_val({"id": "x", "n": 1}) == {"id": "x", "n": 1}
    assert _serialize_val([1, "a"]) == [1, "a"]
    when = datetime(2024, 1, 2, 3, 4, 5)
    assert _serialize_val(when) == when.isoformat()
