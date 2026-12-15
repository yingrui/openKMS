"""ER diagram arrangement — see `app/models/er_graph_layout.py`."""

from typing import Any

from pydantic import BaseModel, Field


class ErGraphLayoutUpdate(BaseModel):
    #: `catalog`, `dataset:<id>` or `model:<id>`.
    scope: str = Field(min_length=1, max_length=128)
    positions: dict[str, dict[str, Any]] = Field(default_factory=dict)
    collapsed: list[str] = Field(default_factory=list)


class ErGraphLayoutResponse(BaseModel):
    scope: str
    positions: dict[str, dict[str, Any]]
    collapsed: list[str]
