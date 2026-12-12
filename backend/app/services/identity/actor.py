"""Who did it: the two values every row records about its creator.

`created_by` is the subject and `created_by_name` is the name a person reads. The name rule is small
but not free — `preferred_username`, else `name`, trimmed, capped at the column width — and it was
copied into twenty-odd routes, each copy a place to drift. Three of them spelled the subject three
ways (`sub`, `p.get("sub")`, `payload.get("sub")`) and five stored the name untrimmed and uncapped.

So the rule lives here once and the routes call it.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

#: `created_by_name` columns are `String(256)`; a longer claim would fail at flush, not at the edge.
NAME_COLUMN_LIMIT = 256


def subject(payload: Mapping[str, Any] | None) -> str | None:
    """The token's subject, or `None` when it carries no usable one.

    A non-string `sub` is `None`: it would otherwise land in a `VARCHAR` column as whatever the IdP
    sent, and every equality check against it would fail later instead of here.
    """
    value = (payload or {}).get("sub")
    return value if isinstance(value, str) else None


def display_name(payload: Mapping[str, Any] | None) -> str | None:
    """The name to show next to a row: `preferred_username`, else `name`, trimmed to the column.

    Empty and whitespace-only claims are `None` — a name column holding `" "` renders as a blank
    cell that looks like missing data but is not.
    """
    data = payload or {}
    value = data.get("preferred_username") or data.get("name")
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value[:NAME_COLUMN_LIMIT] if value else None
