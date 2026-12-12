"""Who is making this call, as a value rather than as a `Request`.

Service code that composes many reads (a rule run, a batch report) needs the caller's claims to
answer "may I read this?" for each one, and to say "unknown + why" for the ones it may not — without
aborting on the first denial. Passing a FastAPI `Request` down to get there couples the service to
the routing layer and makes the same code unreachable from a worker or a scheduled turn, where no
request exists.

So the boundary is drawn once, at the edge: `Caller.from_request` in the route, and plain values
below it. `app/services` never imports `app.api`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.services.identity.actor import display_name as actor_display_name
from app.services.identity.actor import subject as actor_subject


@dataclass(frozen=True)
class Caller:
    """The verified claims of one call, and the subject derived from them.

    ``payload`` is the decoded token (or an empty dict for an anonymous/service call); ``sub`` is
    ``None`` when the token carries no usable subject. Both are exactly what the ACL helpers take,
    so a service can hand ``caller.payload`` / ``caller.sub`` straight to `check_resource_access`
    without knowing anything about HTTP.
    """

    payload: dict
    sub: str | None

    @classmethod
    def from_request(cls, request: Any) -> Caller:
        """Read the claims a middleware attached to the request.

        The single place a `Request` is turned into a `Caller`. Routes call this; services take the
        value it returns.
        """
        payload = getattr(request.state, "openkms_jwt_payload", None) or {}
        return cls(payload=payload, sub=actor_subject(payload))

    @classmethod
    def of(cls, payload: dict | None = None, sub: str | None = None) -> Caller:
        """For callers that are not an HTTP request (a scheduled run, a test)."""
        data = dict(payload or {})
        return cls(payload=data, sub=sub if sub is not None else actor_subject(data))

    @property
    def name(self) -> str | None:
        """The name to record next to this call — `created_by_name` when a row is written."""
        return actor_display_name(self.payload)

    @property
    def actor(self) -> str:
        """The subject, or `""` — the shape `check_resource_access` expects."""
        return self.sub or ""

    def __bool__(self) -> bool:
        return bool(self.payload) or bool(self.sub)
