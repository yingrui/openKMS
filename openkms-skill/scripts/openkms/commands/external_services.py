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


def cmd_contexts_get(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{PATH}/contexts/{ns.id}")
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


def cmd_contexts_update(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {}
    if ns.display_name is not None:
        body["display_name"] = ns.display_name
    if ns.description is not None:
        body["description"] = ns.description
    if not body:
        print("nothing to update", file=sys.stderr)
        sys.exit(2)
    path = f"{PATH}/contexts/{ns.id}"
    confirm_or_abort(
        action=f"update domain context {ns.id}",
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


def cmd_objects_create(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {"name": ns.name, "is_root": bool(ns.is_root)}
    if ns.description:
        body["description"] = ns.description
    path = f"{PATH}/contexts/{ns.context_id}/objects"
    confirm_or_abort(
        action=f"add domain object {ns.name!r}",
        method="POST",
        path=path,
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.post(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_objects_update(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {}
    if ns.name is not None:
        body["name"] = ns.name
    if ns.description is not None:
        body["description"] = ns.description
    if ns.is_root is not None:
        body["is_root"] = bool(ns.is_root)
    if not body:
        print("nothing to update", file=sys.stderr)
        sys.exit(2)
    path = f"{PATH}/contexts/{ns.context_id}/objects/{ns.id}"
    confirm_or_abort(
        action=f"update domain object {ns.id}",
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


def cmd_objects_delete(ns: argparse.Namespace) -> None:
    path = f"{PATH}/contexts/{ns.context_id}/objects/{ns.id}"
    confirm_or_abort(
        action=f"delete domain object {ns.id}",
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


def cmd_associations_create(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {
        "from_object_id": ns.from_object_id,
        "to_object_id": ns.to_object_id,
        "name": ns.name,
    }
    if ns.description:
        body["description"] = ns.description
    path = f"{PATH}/contexts/{ns.context_id}/associations"
    confirm_or_abort(
        action=f"add association {ns.name!r}",
        method="POST",
        path=path,
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.post(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_associations_delete(ns: argparse.Namespace) -> None:
    path = f"{PATH}/contexts/{ns.context_id}/associations/{ns.id}"
    confirm_or_abort(
        action=f"delete association {ns.id}",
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


def cmd_relations_list(ns: argparse.Namespace) -> None:
    path = (
        f"{PATH}/contexts/{ns.context_id}/relations"
        if getattr(ns, "context_id", None)
        else f"{PATH}/relations"
    )
    with client() as s:
        r = s.get(path)
    r.raise_for_status()
    print_json(r.json())


def cmd_relations_create(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {
        "kind": ns.kind,
        "from_context_id": ns.from_context_id,
        "to_context_id": ns.to_context_id,
    }
    if ns.description:
        body["description"] = ns.description
    confirm_or_abort(
        action=f"create {ns.kind} relation",
        method="POST",
        path=f"{PATH}/relations",
        body=body,
        yes=ns.yes,
        dry_run=ns.dry_run,
    )
    with client() as s:
        r = s.post(f"{PATH}/relations", json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_relations_delete(ns: argparse.Namespace) -> None:
    path = f"{PATH}/relations/{ns.id}"
    confirm_or_abort(
        action=f"delete relation {ns.id}",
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
    context_get = contexts_sp.add_parser("get", help="Get one bounded context with domain objects")
    context_get.add_argument("--id", required=True)
    context_get.set_defaults(fn=cmd_contexts_get)
    context_create = contexts_sp.add_parser("create", help="Create a bounded context")
    context_create.add_argument("--api-name", required=True)
    context_create.add_argument("--display-name", required=True)
    context_create.add_argument("--description", default="")
    add_write_flags(context_create)
    context_create.set_defaults(fn=cmd_contexts_create)
    context_update = contexts_sp.add_parser("update", help="Update a bounded context")
    context_update.add_argument("--id", required=True)
    context_update.add_argument("--display-name", default=None)
    context_update.add_argument("--description", default=None)
    add_write_flags(context_update)
    context_update.set_defaults(fn=cmd_contexts_update)

    objects = sp.add_parser(
        "objects",
        help="Domain objects in a context's ubiquitous language (aggregate-level nouns)",
    )
    objects_sp = objects.add_subparsers(dest="object_cmd", required=True)
    object_create = objects_sp.add_parser("create", help="Add a domain object")
    object_create.add_argument("--context-id", required=True)
    object_create.add_argument("--name", required=True)
    object_create.add_argument("--description", default="")
    object_create.add_argument(
        "--is-root",
        action="store_true",
        help="Mark as the optional aggregate-entry role",
    )
    add_write_flags(object_create)
    object_create.set_defaults(fn=cmd_objects_create)
    object_update = objects_sp.add_parser("update", help="Update a domain object")
    object_update.add_argument("--context-id", required=True)
    object_update.add_argument("--id", required=True)
    object_update.add_argument("--name", default=None)
    object_update.add_argument("--description", default=None)
    object_update.add_argument(
        "--is-root",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Set or clear the aggregate-entry role (--is-root / --no-is-root)",
    )
    add_write_flags(object_update)
    object_update.set_defaults(fn=cmd_objects_update)
    object_delete = objects_sp.add_parser("delete", help="Remove a domain object")
    object_delete.add_argument("--context-id", required=True)
    object_delete.add_argument("--id", required=True)
    add_write_flags(object_delete)
    object_delete.set_defaults(fn=cmd_objects_delete)

    associations = sp.add_parser(
        "associations",
        help="Associations between domain objects inside one context",
    )
    associations_sp = associations.add_subparsers(dest="association_cmd", required=True)
    association_create = associations_sp.add_parser("create", help="Add an association")
    association_create.add_argument("--context-id", required=True)
    association_create.add_argument("--from-object-id", required=True)
    association_create.add_argument("--to-object-id", required=True)
    association_create.add_argument("--name", required=True)
    association_create.add_argument("--description", default="")
    add_write_flags(association_create)
    association_create.set_defaults(fn=cmd_associations_create)
    association_delete = associations_sp.add_parser("delete", help="Remove an association")
    association_delete.add_argument("--context-id", required=True)
    association_delete.add_argument("--id", required=True)
    add_write_flags(association_delete)
    association_delete.set_defaults(fn=cmd_associations_delete)

    relations = sp.add_parser("relations", help="Strategic Context Map edges between contexts")
    relations_sp = relations.add_subparsers(dest="relation_cmd", required=True)
    relations_list = relations_sp.add_parser("list", help="List Context Map edges")
    relations_list.add_argument(
        "--context-id",
        default="",
        help="when set, only edges touching this context",
    )
    relations_list.set_defaults(fn=cmd_relations_list)
    relations_create = relations_sp.add_parser("create", help="Add a Context Map edge")
    relations_create.add_argument(
        "--kind",
        required=True,
        choices=("partnership", "shared_kernel", "upstream_downstream", "customer_supplier"),
    )
    relations_create.add_argument(
        "--from-context-id",
        required=True,
        help="upstream for asymmetric kinds; either side for symmetric",
    )
    relations_create.add_argument(
        "--to-context-id",
        required=True,
        help="downstream for asymmetric kinds; either side for symmetric",
    )
    relations_create.add_argument("--description", default="")
    add_write_flags(relations_create)
    relations_create.set_defaults(fn=cmd_relations_create)
    relations_delete = relations_sp.add_parser("delete", help="Remove a Context Map edge")
    relations_delete.add_argument("--id", required=True)
    add_write_flags(relations_delete)
    relations_delete.set_defaults(fn=cmd_relations_delete)
