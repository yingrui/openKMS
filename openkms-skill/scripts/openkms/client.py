"""Shared httpx.Client factory with Bearer auth."""
from __future__ import annotations

import httpx

from .config import load_config


def client(*, bearer: str | None = None, timeout: float = 300.0) -> httpx.Client:
    """Shared client.

    ``bearer`` overrides the personal API key. Workforce agent conversations authenticate as the
    **agent** (its own credential), not as the person running the CLI — same base URL, different token.
    """
    c = load_config()
    return httpx.Client(
        base_url=c["api_base_url"],
        headers={"Authorization": f"Bearer {bearer or c['api_key']}"},
        timeout=timeout,
    )
