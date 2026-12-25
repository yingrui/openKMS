"""OpenID Provider Metadata (OpenID Connect Discovery 1.0)."""

from __future__ import annotations

import asyncio

import httpx

from app.config import settings

_metadata: dict | None = None


def get_oidc_provider_metadata() -> dict:
    """Fetch and cache `{issuer}/.well-known/openid-configuration`."""
    global _metadata
    if _metadata is None:
        issuer = settings.oidc_issuer_url.rstrip("/")
        url = f"{issuer}/.well-known/openid-configuration"
        with httpx.Client(timeout=15.0) as client:
            resp = client.get(url)
            resp.raise_for_status()
            _metadata = resp.json()
    return _metadata


async def get_oidc_provider_metadata_async() -> dict:
    """The discovery document without blocking the event loop on a cold cache."""
    return await asyncio.to_thread(get_oidc_provider_metadata)


def resolve_token_endpoint() -> str:
    """`OPENKMS_OIDC_TOKEN_URL` when set, else the IdP's advertised `token_endpoint`.

    Client-credentials consumers — the worker's own `/internal-api` calls and the `openkms-cli`
    subprocess it spawns — both need this URL. The setting is optional because the issuer already
    publishes it; resolving it here means a deployment configures one value, not three.
    """
    explicit = (settings.oidc_token_url or "").strip()
    if explicit:
        return explicit
    meta = get_oidc_provider_metadata()
    token_ep = meta.get("token_endpoint")
    if isinstance(token_ep, str) and token_ep.strip():
        return token_ep.strip()
    raise ValueError("OPENKMS_OIDC_TOKEN_URL is unset and IdP metadata has no token_endpoint")


def reset_oidc_provider_metadata() -> None:
    global _metadata
    _metadata = None
