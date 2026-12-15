"""ER diagram arrangement: one shared layout per scope, stored rather than remembered per browser."""

from app.api.er_graph_layouts import _response
from app.models.er_graph_layout import ErGraphLayout
from app.schemas.er_graph_layout import ErGraphLayoutUpdate
from app.services.identity.permissions.permission_default_patterns import default_patterns_for_key
from app.services.identity.permissions.permission_catalog import (
    PERM_DATA_READ,
    PERM_DATA_WRITE,
)


def test_a_scope_nobody_arranged_answers_with_the_empty_layout() -> None:
    """No row is not a 404: the frontend asks for the arrangement before it knows whether one exists."""
    answer = _response(None, "model:abc")
    assert answer.scope == "model:abc"
    assert answer.positions == {}
    assert answer.collapsed == []


def test_a_saved_layout_round_trips() -> None:
    row = ErGraphLayout(
        scope="dataset:d1",
        positions={"ds-1": {"x": 468, "y": 469}},
        collapsed=["ds-2"],
    )
    answer = _response(row, "dataset:d1")
    assert answer.positions == {"ds-1": {"x": 468, "y": 469}}
    assert answer.collapsed == ["ds-2"]


def test_the_update_body_defaults_to_an_empty_arrangement() -> None:
    body = ErGraphLayoutUpdate(scope="catalog")
    assert body.positions == {}
    assert body.collapsed == []


def test_the_endpoints_are_reachable_on_the_data_keys() -> None:
    """A layout is a picture of joins the reader may already see: data:read to look, data:write to move."""
    read_fe, read_be = default_patterns_for_key(PERM_DATA_READ)
    write_fe, write_be = default_patterns_for_key(PERM_DATA_WRITE)
    assert "GET /api/er-graph-layouts" in read_be
    assert "PUT /api/er-graph-layouts" in write_be
    assert read_fe and write_fe
