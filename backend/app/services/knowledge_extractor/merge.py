"""Merging extracted values across chunks: fill gaps, keep the earliest evidence, record conflicts."""

from __future__ import annotations

import hashlib
import json
from typing import Any


def normalized_hash(value: Any) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, default=str).encode()
    ).hexdigest()[:32]


def earlier_evidence(a: dict | None, b: dict | None) -> dict | None:
    if not a:
        return b
    if not b:
        return a
    sa = a.get("start")
    sb = b.get("start")
    if sa is None:
        return b if sb is not None else a
    if sb is None:
        return a
    return a if sa <= sb else b


def merge_properties(target: dict[str, Any], incoming: dict[str, Any]) -> list[dict[str, Any]]:
    """Fill missing keys in `target` and return conflicts for keys whose values disagree."""
    conflicts: list[dict[str, Any]] = []
    for key, value in incoming.items():
        if value in (None, ""):
            continue
        if key not in target:
            target[key] = value
            continue
        existing = target[key]
        if existing == value or str(existing) == str(value):
            continue
        conflicts.append({"property": key, "values": [existing, value]})
    return conflicts
