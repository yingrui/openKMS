#!/usr/bin/env python3
"""Fail on a function-local import that shadows a module-level one and is used before it runs.

`import asyncio` inside a function makes `asyncio` local for the whole function, so a use *earlier in
the function* raises `UnboundLocalError`. Two upload endpoints in `api/documents.py` carried the same
two lines: `upload_document` was fixed in November, the copy in `upload_document_chunked` kept
returning 500 on every chunked upload a month later.

Only the broken shape is reported — the name is used **above** every local import of it in that
function. One case it does **not** catch: a local import inside a branch that another branch skips
(`if x: import asyncio` / `await asyncio.sleep(0)` below) still raises UnboundLocalError on the other
path, and that needs control-flow analysis. A local import placed before its uses is noise (there are forty of those, all harmless);
the module-level import is what makes the whole thing avoidable in the first place.

    uv run python scripts/check_shadowing_imports.py
    uv run python scripts/check_shadowing_imports.py --self-test
"""
from __future__ import annotations

import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"


def _bound_names(nodes: list[ast.stmt]) -> set[str]:
    """Names the statements bind at top level — `import x` binds `x`, `from m import x` binds `x`."""
    names: set[str] = set()
    for node in nodes:
        if isinstance(node, ast.Import):
            for alias in node.names:
                names.add(alias.asname or alias.name.split(".")[0])
        elif isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if alias.name != "*":
                    names.add(alias.asname or alias.name)
    return names


def shadowing(tree: ast.AST) -> list[tuple[str, int, str]]:
    """(function name, use line, name) for a module-level name used above its local import."""
    if not isinstance(tree, ast.Module):
        return []
    top = _bound_names(tree.body)
    out: list[tuple[str, int, str]] = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        # name -> the lines where this function imports it locally
        local: dict[str, list[int]] = {}
        for inner in ast.walk(node):
            if inner is node or not isinstance(inner, (ast.Import, ast.ImportFrom)):
                continue
            for name in _bound_names([inner]):
                if name in top:
                    local.setdefault(name, []).append(inner.lineno)
        for name, import_lines in local.items():
            # Reading the name anywhere above its first import is the UnboundLocalError path. A local
            # import guarded by an early return (both branches import it) is fine: the first use is
            # after the first import.
            uses = [
                inner.lineno
                for inner in ast.walk(node)
                if isinstance(inner, ast.Name) and inner.id == name and isinstance(inner.ctx, ast.Load)
            ]
            if uses and min(uses) < min(import_lines):
                out.append((node.name, min(uses), name))
    return out


def scan() -> list[tuple[str, str, int, str]]:
    hits: list[tuple[str, str, int, str]] = []
    for path in sorted(APP.rglob("*.py")):
        try:
            tree = ast.parse(path.read_text(errors="ignore"))
        except SyntaxError:
            continue
        for fn, line, name in shadowing(tree):
            hits.append((str(path.relative_to(ROOT)), fn, line, name))
    return hits


def self_test() -> int:
    """The two shapes that bit, and a local import of a name the module does not import."""
    cases = [
        # the bug: use above a local import that makes the name local
        ("import asyncio\n\nasync def f():\n    await asyncio.to_thread(x)\n    if y:\n        import asyncio\n", True),
        # harmless: import first, use after
        ("import asyncio\n\nasync def f():\n    import asyncio\n    await asyncio.to_thread(x)\n", False),
        # no module-level import to shadow
        ("def f():\n    import asyncio\n    return asyncio\n", False),
    ]
    failures = 0
    for source, expect in cases:
        got = bool(shadowing(ast.parse(source)))
        if got != expect:
            print(f"check-shadowing-imports --self-test: expected {expect}, got {got}: {source!r}", file=sys.stderr)
            failures += 1
    if failures:
        return 1
    print(f"check-shadowing-imports --self-test: OK ({len(cases)} cases)")
    return 0


def main(argv: list[str]) -> int:
    if "--self-test" in argv:
        return self_test()
    hits = scan()
    if hits:
        for path, fn, line, name in hits:
            print(
                f"check-shadowing-imports: {path}:{line} {fn}() imports {name!r} locally, "
                f"shadowing the module-level import — delete the local import",
                file=sys.stderr,
            )
        print(f"check-shadowing-imports: {len(hits)} shadowing import(s)", file=sys.stderr)
        return 1
    print("check-shadowing-imports: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
