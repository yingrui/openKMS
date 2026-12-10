"""POST process heartbeats to the API from worker / scheduler."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from app.config import settings
from app.services.platform.boundaries import aboundary
from app.services.platform.heartbeat.internal_service_auth import (
    build_internal_service_request_auth,
    forget_oidc_token,
)
from app.services.platform.heartbeat.process_heartbeat_registry import ProcessRole

logger = logging.getLogger(__name__)


async def report_process_heartbeat(
    role: ProcessRole,
    instance_id: str,
    *,
    message: str | None = None,
    meta: dict[str, Any] | None = None,
) -> None:
    base = (settings.openkms_backend_url or "").strip().rstrip("/")
    if not base:
        logger.warning("OPENKMS_BACKEND_URL unset; skipping process heartbeat")
        return

    url = f"{base}/internal-api/process-heartbeat"
    payload = {
        "role": role,
        "instance_id": instance_id,
        "message": message,
        "meta": meta or {},
    }

    # A heartbeat is telemetry: if the IdP is unreachable the loop that sends it must keep its own work. Only a missing
    # configuration is a decision to skip; a timeout is an outage and is logged as one.
    async with aboundary(f"process heartbeat auth for {role}/{instance_id}", logger=logger, level=logging.WARNING) as failed:
        headers, auth = await asyncio.to_thread(build_internal_service_request_auth)
    if failed:
        return

    async with aboundary(f"process heartbeat for {role}/{instance_id}", logger=logger, level=logging.WARNING) as failed:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(url, json=payload, headers=headers, auth=auth)
        if response.status_code == 401:
            # The cached client-credentials token was refused: drop it so the next beat asks for a new one instead of
            # repeating the same 401 until the TTL runs out.
            forget_oidc_token()
        if response.status_code >= 400:
            logger.warning(
                "Process heartbeat failed for %s/%s: HTTP %s %s",
                role,
                instance_id,
                response.status_code,
                response.text[:200],
            )
