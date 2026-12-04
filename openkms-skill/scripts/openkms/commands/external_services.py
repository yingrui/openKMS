"""ontology domain-services — the business operations a Function may call."""
from __future__ import annotations

import argparse
import json
import sys
from typing import Any

from .._confirm import add_write_flags, confirm_or_abort
from ..client import client
from .._io import print_json

PATH = "/api/ontology/domain-services"


def _parse_json_arg(label: str, value: str) -> Any:
    try:
        return json.loads(value)
    except json.JSONDecodeError as e:
        print(f"--{label}: invalid JSON ({e})", file=sys.stderr)
        sys.exit(2)


def cmd_list(_: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(PATH)
    r.raise_for_status()
    print_json(r.json())


def cmd_create(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {
        "api_name": ns.api_name,
        "display_name": ns.display_name,
        "context_id": getattr(ns, "context_id", "") or None,
        "kind": ns.kind,
        "auth_kind": ns.auth_kind,
        "allowed_paths": ns.allowed_paths,
    }
    if ns.base_url:
        body["base_url"] = ns.base_url
    for key in ("cluster_id", "namespace", "service"):
        value = getattr(ns, key, "")
        if value:
            body[key] = value
    if ns.port:
        body["port"] = ns.port
    if ns.base_path:
        body["base_path"] = ns.base_path
    if ns.description:
        body["description"] = ns.description
    if ns.auth_header_name:
        body["auth_header_name"] = ns.auth_header_name
    if ns.secret:
        body["secret"] = ns.secret
    if ns.timeout_seconds:
        body["timeout_seconds"] = ns.timeout_seconds

    confirm_or_abort(
        action=f"register domain service {ns.api_name!r}",
        method="POST",
        path=PATH,
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.post(PATH, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_update(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {}
    for key in (
        "display_name",
        "context_id",
        "base_url",
        "kind",
        "cluster_id",
        "namespace",
        "service",
        "port",
        "base_path",
        "auth_kind",
        "auth_header_name",
        "secret",
        "timeout_seconds",
    ):
        value = getattr(ns, key, None)
        if value is not None:
            body[key] = value
    if ns.allowed_paths is not None:
        body["allowed_paths"] = ns.allowed_paths
    if not body:
        print("update: nothing to update (no fields supplied)", file=sys.stderr)
        sys.exit(2)
    path = f"{PATH}/{ns.id}"
    confirm_or_abort(
        action=f"update domain service {ns.id}",
        method="PATCH",
        path=path,
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.patch(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_contexts_list(_: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{PATH}/contexts")
    r.raise_for_status()
    print_json(r.json())


def cmd_contexts_create(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {
        "api_name": ns.api_name,
        "display_name": ns.display_name,
    }
    if ns.description:
        body["description"] = ns.description
    confirm_or_abort(
        action=f"create bounded context {ns.api_name!r}",
        method="POST",
        path=f"{PATH}/contexts",
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.post(f"{PATH}/contexts", json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_delete(ns: argparse.Namespace) -> None:
    path = f"{PATH}/{ns.id}"
    confirm_or_abort(
        action=f"delete domain service {ns.id}",
        method="DELETE",
        path=path,
        body=None,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.delete(path)
    r.raise_for_status()
    print_json({"deleted": ns.id})


def add_subparser(sub) -> None:
    p = sub.add_parser("domain-services", help="Domain Services a Function may call")
    sp = p.add_subparsers(dest="ext_cmd", required=True)

    sp.add_parser("list", help="List registered services (secrets are never returned)").set_defaults(
        fn=cmd_list
    )

    cr = sp.add_parser("create", help="Register a service")
    cr.add_argument("--api-name", required=True, help='name the Function uses: client.external("NAME")')
    cr.add_argument("--display-name", required=True)
    cr.add_argument("--context-id", default="", help="bounded context id; defaults to unassigned")
    cr.add_argument("--kind", default="http", choices=("http", "k8s_service"))
    cr.add_argument("--base-url", default="", help="http only: origin, e.g. http://backend:8200")
    cr.add_argument("--cluster-id", default="", help="k8s_service only")
    cr.add_argument("--namespace", default="", help="k8s_service only")
    cr.add_argument("--service", default="", help="k8s_service only")
    cr.add_argument("--port", type=int, default=0, help="k8s_service only")
    cr.add_argument("--base-path", default="", help="fixed mount prefix, e.g. /app")
    cr.add_argument(
        "--auth-kind", default="none", choices=("none", "bearer", "header", "hmac")
    )
    cr.add_argument("--auth-header-name", default="")
    cr.add_argument("--secret", default="")
    cr.add_argument(
        "--allowed-paths",
        nargs="+",
        required=True,
        help="path prefixes the service may be called on, e.g. /api/jobs",
    )
    cr.add_argument("--timeout-seconds", type=int, default=0)
    cr.add_argument("--description", default="")
    add_write_flags(cr)
    cr.set_defaults(fn=cmd_create)

    up = sp.add_parser("update", help="Update a service (omit --secret to keep it)")
    up.add_argument("--id", required=True)
    up.add_argument("--display-name", default=None)
    up.add_argument("--context-id", default=None)
    up.add_argument("--base-url", default=None)
    up.add_argument("--kind", default=None, choices=("http", "k8s_service"))
    up.add_argument("--cluster-id", default=None)
    up.add_argument("--namespace", default=None)
    up.add_argument("--service", default=None)
    up.add_argument("--port", type=int, default=None)
    up.add_argument("--base-path", default=None)
    up.add_argument("--auth-kind", default=None, choices=("none", "bearer", "header", "hmac"))
    up.add_argument("--auth-header-name", default=None)
    up.add_argument("--secret", default=None)
    up.add_argument("--allowed-paths", nargs="+", default=None)
    up.add_argument("--timeout-seconds", type=int, default=None)
    add_write_flags(up)
    up.set_defaults(fn=cmd_update)

    dl = sp.add_parser("delete", help="Delete a service")
    dl.add_argument("--id", required=True)
    add_write_flags(dl)
    dl.set_defaults(fn=cmd_delete)

    contexts = sp.add_parser("contexts", help="Bounded contexts that group Domain Services")
    contexts_sp = contexts.add_subparsers(dest="context_cmd", required=True)
    contexts_sp.add_parser("list", help="List bounded contexts").set_defaults(fn=cmd_contexts_list)
    context_create = contexts_sp.add_parser("create", help="Create a bounded context")
    context_create.add_argument("--api-name", required=True)
    context_create.add_argument("--display-name", required=True)
    context_create.add_argument("--description", default="")
    add_write_flags(context_create)
    context_create.set_defaults(fn=cmd_contexts_create)
