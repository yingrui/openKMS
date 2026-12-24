"""knowledge-extractor — extraction profiles, runs, candidate review and apply.

A run never writes the ontology: it produces candidates (object / link / action) with evidence and
deterministic checks. `runs apply` writes the accepted candidates through the existing object/link
write services and Action execution; `runs revert` undoes what it can.

Review commands (`candidates revise`, `candidates decide`, `runs apply`, `runs revert`) are writes and
need `--yes` on a non-TTY.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from .._confirm import add_write_flags, confirm_or_abort
from ..client import client
from .._io import print_json

BASE = "/api/knowledge-extractor"


def _parse_json_arg(raw: str, flag: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise SystemExit(f"{flag} is not valid JSON: {exc}") from exc


def _parse_value(raw: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


def _mapping_body(ns: argparse.Namespace) -> dict[str, Any] | None:
    if getattr(ns, "mapping_file", None):
        return json.loads(Path(ns.mapping_file).read_text(encoding="utf-8"))
    if getattr(ns, "mapping", None):
        return _parse_json_arg(ns.mapping, "--mapping")
    return None


def cmd_profiles_list(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{BASE}/profiles")
    r.raise_for_status()
    print_json(r.json())


def cmd_profiles_get(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{BASE}/profiles/{ns.id}")
    r.raise_for_status()
    print_json(r.json())


def cmd_profiles_create(ns: argparse.Namespace) -> None:
    mapping = _mapping_body(ns) or {}
    body: dict[str, Any] = {
        "name": ns.name,
        "source_kind": ns.source_kind,
        "source_channel_id": ns.channel_id,
        "mapping": mapping,
    }
    if ns.description is not None:
        body["description"] = ns.description
    if ns.model_id is not None:
        body["model_id"] = ns.model_id
    confirm_or_abort(
        "create extraction profile", "POST", f"{BASE}/profiles", body, ns.yes, ns.dry_run
    )
    with client() as s:
        r = s.post(f"{BASE}/profiles", json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_profiles_update(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {}
    for key in ("name", "description", "source_kind", "model_id"):
        value = getattr(ns, key, None)
        if value is not None:
            body[key] = value
    if ns.channel_id is not None:
        body["source_channel_id"] = ns.channel_id
    mapping = _mapping_body(ns)
    if mapping is not None:
        body["mapping"] = mapping
    if not body:
        raise SystemExit("Nothing to update — pass at least one field.")
    path = f"{BASE}/profiles/{ns.id}"
    confirm_or_abort("update extraction profile", "PUT", path, body, ns.yes, ns.dry_run)
    with client() as s:
        r = s.put(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_profiles_delete(ns: argparse.Namespace) -> None:
    path = f"{BASE}/profiles/{ns.id}"
    confirm_or_abort("delete extraction profile", "DELETE", path, None, ns.yes, ns.dry_run)
    with client() as s:
        r = s.delete(path)
    r.raise_for_status()
    print(f"deleted extraction profile {ns.id}")


def cmd_run(ns: argparse.Namespace) -> None:
    if ns.all_sources and ns.doc:
        raise SystemExit("pass either --all or --doc (repeatable), not both")
    body: dict[str, Any] = {"mode": "all"}
    if ns.doc:
        body = {"mode": "selected", "source_ids": list(ns.doc)}
    path = f"{BASE}/profiles/{ns.profile}/runs"
    confirm_or_abort("start extraction run", "POST", path, body, ns.yes, ns.dry_run)
    with client() as s:
        r = s.post(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_runs_list(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{BASE}/profiles/{ns.profile}/runs")
    r.raise_for_status()
    print_json(r.json())


def cmd_runs_get(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{BASE}/runs/{ns.id}")
    r.raise_for_status()
    print_json(r.json())


def cmd_runs_apply(ns: argparse.Namespace) -> None:
    path = f"{BASE}/runs/{ns.id}/apply"
    confirm_or_abort("apply run", "POST", path, None, ns.yes, ns.dry_run)
    with client() as s:
        r = s.post(path)
    r.raise_for_status()
    print_json(r.json())


def cmd_runs_revert(ns: argparse.Namespace) -> None:
    path = f"{BASE}/runs/{ns.id}/revert"
    confirm_or_abort("revert run", "POST", path, None, ns.yes, ns.dry_run)
    with client() as s:
        r = s.post(path)
    r.raise_for_status()
    print_json(r.json())


def cmd_candidates_list(ns: argparse.Namespace) -> None:
    params: dict[str, Any] = {"limit": ns.limit, "offset": ns.offset}
    if ns.status:
        params["status"] = ns.status
    if ns.kind:
        params["kind"] = ns.kind
    if ns.issues:
        params["has_issue"] = "true"
    if ns.source:
        params["source"] = ns.source
    if ns.run_item_id:
        params["run_item_id"] = ns.run_item_id
    with client() as s:
        r = s.get(f"{BASE}/runs/{ns.run_id}/candidates", params=params)
    r.raise_for_status()
    print_json(r.json())


def cmd_candidates_get(ns: argparse.Namespace) -> None:
    with client() as s:
        r = s.get(f"{BASE}/candidates/{ns.id}")
    r.raise_for_status()
    print_json(r.json())


def cmd_candidates_revise(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {}
    if ns.data:
        body["data"] = _parse_json_arg(ns.data, "--data")
    if ns.source_ref:
        body["link_source_ref"] = _parse_json_arg(ns.source_ref, "--source-ref")
    if ns.target_ref:
        body["link_target_ref"] = _parse_json_arg(ns.target_ref, "--target-ref")
    if ns.action_target:
        body["action_target"] = _parse_json_arg(ns.action_target, "--action-target")
    if ns.reason:
        body["reason"] = ns.reason
    if ns.set_values:
        with client() as s:
            current = s.get(f"{BASE}/candidates/{ns.id}")
        current.raise_for_status()
        candidate = current.json()
        kind = candidate.get("kind")
        container = "params" if kind == "action" else "properties"
        if kind not in ("object", "action"):
            raise SystemExit("--set applies to object properties or action params; use --source-ref/--target-ref for a link")
        data = dict(candidate.get("data") or {})
        values = dict(data.get(container) or {})
        for entry in ns.set_values:
            if "=" not in entry:
                raise SystemExit(f"--set expects key=value, got {entry!r}")
            key, raw = entry.split("=", 1)
            values[key] = _parse_value(raw)
        data[container] = values
        body["data"] = data
    if not body:
        raise SystemExit("Nothing to revise — pass --data, --set, refs, or --reason.")
    path = f"{BASE}/candidates/{ns.id}"
    confirm_or_abort("revise candidate", "PUT", path, body, ns.yes, ns.dry_run)
    with client() as s:
        r = s.put(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_candidates_decide(ns: argparse.Namespace) -> None:
    body: dict[str, Any] = {"action": ns.action, "scope": ns.scope}
    if ns.reason:
        body["reason"] = ns.reason
    if ns.override:
        body["override"] = True
    if ns.override_reason:
        body["override_reason"] = ns.override_reason
    path = f"{BASE}/candidates/{ns.id}/decision"
    confirm_or_abort("decide candidate", "POST", path, body, ns.yes, ns.dry_run)
    with client() as s:
        r = s.post(path, json=body)
    r.raise_for_status()
    print_json(r.json())


def cmd_sources(ns: argparse.Namespace) -> None:
    params = {
        "target_kind": ns.target_kind,
        "target_type_id": ns.target_type,
        "target_id": ns.target_id,
    }
    with client() as s:
        r = s.get(f"{BASE}/sources", params=params)
    r.raise_for_status()
    print_json(r.json())


def add_subparser(sub) -> None:
    p = sub.add_parser(
        "knowledge-extractor",
        help="Knowledge Extractor: extraction profiles, runs, candidate review, apply/revert",
    )
    sp = p.add_subparsers(dest="ke_cmd", required=True)

    # --- profiles ---------------------------------------------------------------------------------
    profiles = sp.add_parser("profiles", help="Extraction profiles (definition + settings)")
    psp = profiles.add_subparsers(dest="ke_profiles_cmd", required=True)
    psp.add_parser("list", help="List extraction profiles").set_defaults(fn=cmd_profiles_list)
    g = psp.add_parser("get", help="Get one profile")
    g.add_argument("--id", required=True)
    g.set_defaults(fn=cmd_profiles_get)
    c = psp.add_parser("create", help="Create a profile")
    c.add_argument("--name", required=True)
    c.add_argument("--description", default=None)
    c.add_argument(
        "--source-kind", required=True, choices=("document_channel", "article_channel")
    )
    c.add_argument("--channel-id", required=True)
    c.add_argument("--model-id", default=None)
    c.add_argument("--mapping", default=None, help="mapping JSON (objects/links/actions)")
    c.add_argument("--mapping-file", default=None, help="path to a mapping JSON file")
    add_write_flags(c)
    c.set_defaults(fn=cmd_profiles_create)
    u = psp.add_parser("update", help="Update a profile (saving bumps its version)")
    u.add_argument("--id", required=True)
    u.add_argument("--name", default=None)
    u.add_argument("--description", default=None)
    u.add_argument("--source-kind", default=None, choices=("document_channel", "article_channel"))
    u.add_argument("--channel-id", default=None)
    u.add_argument("--model-id", default=None)
    u.add_argument("--mapping", default=None)
    u.add_argument("--mapping-file", default=None)
    add_write_flags(u)
    u.set_defaults(fn=cmd_profiles_update)
    d = psp.add_parser("delete", help="Delete a profile (runs and sources are kept)")
    d.add_argument("--id", required=True)
    add_write_flags(d)
    d.set_defaults(fn=cmd_profiles_delete)

    # --- run --------------------------------------------------------------------------------------
    rn = sp.add_parser("run", help="Start a run over the channel or selected sources")
    rn.add_argument("--profile", required=True)
    rn.add_argument("--all", dest="all_sources", action="store_true", help="whole channel")
    rn.add_argument("--doc", action="append", default=[], help="repeatable source id (document or article)")
    add_write_flags(rn)
    rn.set_defaults(fn=cmd_run)

    # --- runs -------------------------------------------------------------------------------------
    runs = sp.add_parser("runs", help="List/inspect runs, apply or revert them")
    rsp = runs.add_subparsers(dest="ke_runs_cmd", required=True)
    rl = rsp.add_parser("list", help="Runs of a profile")
    rl.add_argument("--profile", required=True)
    rl.set_defaults(fn=cmd_runs_list)
    rg = rsp.add_parser("get", help="Run detail: items, counts, status")
    rg.add_argument("id")
    rg.set_defaults(fn=cmd_runs_get)
    ra = rsp.add_parser("apply", help="Apply the accepted candidates of a run")
    ra.add_argument("id")
    add_write_flags(ra)
    ra.set_defaults(fn=cmd_runs_apply)
    rr = rsp.add_parser("revert", help="Revert what a run applied")
    rr.add_argument("id")
    add_write_flags(rr)
    rr.set_defaults(fn=cmd_runs_revert)

    # --- candidates -------------------------------------------------------------------------------
    cands = sp.add_parser("candidates", help="Candidate queue: list, get, revise, decide")
    csp = cands.add_subparsers(dest="ke_candidates_cmd", required=True)
    cl = csp.add_parser("list", help="List candidates of a run")
    cl.add_argument("run_id")
    cl.add_argument("--status", default=None, choices=("pending", "accepted", "rejected", "applied", "reverted", "skipped"))
    cl.add_argument("--kind", default=None, choices=("object", "link", "action"))
    cl.add_argument("--issues", action="store_true", help="only candidates with a failed check")
    cl.add_argument("--source", default=None, choices=("model", "manual"))
    cl.add_argument("--run-item-id", default=None)
    cl.add_argument("--limit", type=int, default=50)
    cl.add_argument("--offset", type=int, default=0)
    cl.set_defaults(fn=cmd_candidates_list)
    cg = csp.add_parser("get", help="Candidate detail (evidence, checks, history)")
    cg.add_argument("id")
    cg.set_defaults(fn=cmd_candidates_get)
    cr = csp.add_parser("revise", help="Revise candidate values, link endpoints or action target")
    cr.add_argument("id")
    cr.add_argument("--data", default=None, help="full data JSON (object properties / action params)")
    cr.add_argument("--set", dest="set_values", action="append", default=[], help="repeatable key=value (values parsed as JSON when possible)")
    cr.add_argument("--source-ref", default=None, help="link source endpoint JSON")
    cr.add_argument("--target-ref", default=None, help="link target endpoint JSON")
    cr.add_argument("--action-target", default=None, help="action target JSON")
    cr.add_argument("--reason", default=None)
    add_write_flags(cr)
    cr.set_defaults(fn=cmd_candidates_revise)
    cd = csp.add_parser("decide", help="Accept or reject a candidate")
    cd.add_argument("id")
    cd.add_argument("--action", required=True, choices=("accept", "reject"))
    cd.add_argument("--reason", default=None)
    cd.add_argument("--scope", default="this", choices=("this", "rule"))
    cd.add_argument("--override", action="store_true", help="accept despite failed checks")
    cd.add_argument("--override-reason", default=None)
    add_write_flags(cd)
    cd.set_defaults(fn=cmd_candidates_decide)

    # --- sources ----------------------------------------------------------------------------------
    src = sp.add_parser("sources", help="Provenance of an object or link")
    src.add_argument("--target-kind", required=True, choices=("object", "link"))
    src.add_argument("--target-type", required=True)
    src.add_argument("--target-id", required=True)
    src.set_defaults(fn=cmd_sources)
