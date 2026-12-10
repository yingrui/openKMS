"""The heartbeat client is telemetry: an outage must not take the loop that sends it down with it."""

from __future__ import annotations

import asyncio

import pytest

from app.config import settings
from app.services.platform.heartbeat import process_heartbeat_client as client


@pytest.fixture(autouse=True)
def backend_url(monkeypatch):
    monkeypatch.setattr(settings, "openkms_backend_url", "http://127.0.0.1:9", raising=False)


def test_an_unreachable_idp_does_not_raise(monkeypatch):
    """The scheduler used to die here: `httpx.ReadTimeout` from the token fetch escaped a handler that caught only
    `ValueError`, so one unreachable IdP stopped every scheduled job."""

    def explode():
        raise RuntimeError("idp down")

    monkeypatch.setattr(client, "build_internal_service_request_auth", explode)
    asyncio.run(client.report_process_heartbeat("scheduler", "scheduler"))


def test_no_backend_url_means_no_request(monkeypatch):
    monkeypatch.setattr(settings, "openkms_backend_url", "", raising=False)
    called = []
    monkeypatch.setattr(client, "build_internal_service_request_auth", lambda: called.append(1) or ({}, None))
    asyncio.run(client.report_process_heartbeat("worker", "w1"))
    assert called == []


def test_a_refused_token_is_forgotten(monkeypatch):
    """A 401 means the cached client-credentials token is worthless: the next beat must ask for a new one, not repeat
    the same rejection until its TTL runs out."""
    from app.services.platform.heartbeat import internal_service_auth

    internal_service_auth._oidc_token_cache = "stale-token"
    internal_service_auth._oidc_token_expires_at = 10**12
    monkeypatch.setattr(client, "build_internal_service_request_auth", lambda: ({"Authorization": "Bearer x"}, None))

    class Response:
        status_code = 401
        text = '{"detail":{"code":"INVALID_OR_EXPIRED_TOKEN"}}'

    class FakeHttp:
        def __init__(self, *args, **kwargs):
            del args, kwargs

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            del exc
            return False

        async def post(self, *args, **kwargs):
            del args, kwargs
            return Response()

    monkeypatch.setattr(client.httpx, "AsyncClient", FakeHttp)
    asyncio.run(client.report_process_heartbeat("scheduler", "scheduler"))
    assert internal_service_auth._oidc_token_cache is None
