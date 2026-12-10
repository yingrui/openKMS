#!/usr/bin/env python3
"""Every `app.<package>.<name>` written in backend Python must resolve to a module that exists.

`pytest` imports the tests, and the tests import the app — but they do not import `scheduler.py` or `worker.py`, and they
never re-run a migration. After the services split, 48 files still named the old paths: the gates were green, `alembic
upgrade head` was a no-op on an already-migrated database, and the dev server would not start.

This checks the two things that were silently wrong: the module path exists, and the entry points import.
"""
from __future__ import annotations

import importlib.util
import logging
import re
import sys
from pathlib import Path

from app.services.platform.boundaries import boundary

ROOT = Path(__file__).resolve().parent.parent
ENTRY_POINTS = ('scheduler.py', 'worker.py')
#: Only `app.<something that exists at the top level>` — otherwise `app.add_middleware` on the FastAPI instance reads as a
#: module path. Built from the package itself, so it cannot drift.
TOP_LEVEL = sorted(
    p.stem if p.is_file() else p.name
    for p in (ROOT / 'app').iterdir()
    if not p.name.startswith('__') and (p.suffix == '.py' or (p / '__init__.py').is_file())
)
MODULE_REF = re.compile(r'\bapp\.((?:' + '|'.join(map(re.escape, TOP_LEVEL)) + r')(?:\.[a-z_][\w]*)*)\b')


def _resolves(dotted: str) -> bool:
    """A module path, or a module path plus the name of something defined in it.

    The prefix that exists on disk is not the answer on its own: `app.services.workspace.schedules.schedule_slots` used to
    pass because `app.services` is a package — the check stopped at the first prefix it recognised and never looked at what
    came after it. Whatever follows the module has to be a name that module actually defines.
    """
    parts = dotted.split('.')
    for cut in range(len(parts), 0, -1):
        base = ROOT.joinpath(*parts[:cut])
        if base.with_suffix('.py').is_file() or (base / '__init__.py').is_file():
            rest = parts[cut:]
            if not rest:
                return True
            return _defines(parts[:cut], rest)
        if base.is_dir():
            return False
    return False


def _defines(module_parts: list[str], names: list[str]) -> bool:
    """Whether the module `module_parts` defines each name in turn (an attribute, not a submodule)."""
    try:
        target = importlib.import_module('.'.join(module_parts))
    except Exception:  # noqa: BLE001 — a module that cannot import cannot define the name; that is the answer
        return False
    for name in names:
        # `hasattr`, not `getattr(...) is None`: a setting that is unset is still a setting, and those were reported as
        # missing module paths.
        if not hasattr(target, name):
            return False
        target = getattr(target, name)
    return True


def stale_paths() -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for path in sorted(ROOT.rglob('*.py')):
        if '.venv' in path.parts or '__pycache__' in path.parts:
            continue
        # `data/` holds Agent Project workspaces: other repositories, checked out at runtime and not this package.
        if 'data' in path.relative_to(ROOT).parts[:1]:
            continue
        # This script names broken paths on purpose (the self-test).
        if path.resolve() == Path(__file__).resolve():
            continue
        for dotted in sorted(set(MODULE_REF.findall(path.read_text()))):
            if not _resolves(f'app.{dotted}'):
                out.append((str(path.relative_to(ROOT)), f'app.{dotted}'))
    return out


def broken_entry_points() -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for name in ENTRY_POINTS:
        path = ROOT / name
        if not path.is_file():
            continue
        spec = importlib.util.spec_from_file_location(f'_check_{path.stem}', path)
        module = importlib.util.module_from_spec(spec)
        # A boundary, not a blind except: the contract here is "load it and report whatever went wrong", which is exactly
        # what `app/services/platform/boundaries.py` exists for (`BLE001` is enabled repo-wide).
        with boundary(f'import {name}', logger=logging.getLogger(__name__)) as failed:
            spec.loader.exec_module(module)
        if failed:
            out.append((name, f'{type(failed[0]).__name__}: {failed[0]}'))
    return out


def self_test() -> int:
    """Positive control: a path that ends in a real package but names nothing inside it must not resolve."""
    cases = {
        'app.services.workspace.schedules.schedule_slots': False,
        'app.services.platform.heartbeat.internal_service_auth': True,
        'app.services.platform.boundaries.boundary': True,
        'app.models.nope': False,
    }
    bad = [(path, expected, _resolves(path)) for path, expected in cases.items() if _resolves(path) != expected]
    for path, expected, got in bad:
        print(f'  self-test: {path} expected {expected}, got {got}', file=sys.stderr)
    if bad:
        print(f'check-module-paths: self-test FAILED ({len(bad)} case(s))', file=sys.stderr)
        return 1
    print(f'check-module-paths: self-test OK ({len(cases)} cases)')
    return 0


def main() -> int:
    if '--self-test' in sys.argv:
        return self_test()
    stale = stale_paths()
    broken = broken_entry_points()
    for where, what in stale:
        print(f'  {where}: {what} does not resolve', file=sys.stderr)
    for where, what in broken:
        print(f'  {where}: {what}', file=sys.stderr)
    if stale or broken:
        print(f'check-module-paths: {len(stale)} stale module path(s), {len(broken)} entry point(s) that do not import.',
              file=sys.stderr)
        return 1
    print('check-module-paths: OK')
    return 0


if __name__ == '__main__':
    sys.exit(main())
