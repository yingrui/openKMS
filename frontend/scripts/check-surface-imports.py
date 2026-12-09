#!/usr/bin/env python3
"""Guardrail: the layer above a product surface must not import the surface's modules.

`pages/<surface>/` is one product surface — one route tree and the components only it uses. The split
into surfaces bought exactly one property: "where does this live" answers itself, and a surface can
change without another one noticing. A module-level import across that line spends the property
silently: nothing fails, the two surfaces just become one thing with two names.

Stylesheets were the only half that had a gate (`check-shared-styles.sh`, rule 1 — and even that one
was blind to hyphenated filenames for a while). Modules had none, which is why three cross-surface
cycles sat in the tree unnoticed: `catalog ⇄ insights`, `ontology ⇄ ontology-manager`,
`knowledge-bases ⇄ workforce`.

What it checks:

* **surface → surface** — must not happen. The shared thing belongs in `pages/shared/` (if several
  surfaces need plain values or small primitives) or `components/` (if it is UI). A surface may still
  *link* to another surface's route by URL — that is a string, not a dependency.
* **`pages/` root files → any surface** — same rule. `Home.tsx`, `GlobalSearch.tsx` and friends are
  the app-level pages: they sit above every surface. (They were skipped entirely until this was
  written, which made them the one place the rule did not apply.)
* **`pages/shared/` → any surface** — must not happen. The shared layer is what everyone depends on;
  it reaching into a product is the inversion the split was meant to remove.
* **`components/` → any surface** — must not happen either. `components/` is reused *across* routes,
  so an import from it into one route tree makes that component route-bound: it cannot be used
  anywhere else without dragging the surface along. Small value modules both sides need go to
  `pages/shared/`.

The baseline lists the `surface → surface` edges that exist today; it may only shrink. Removing an
edge is a good change and needs no permission — just delete its line. The two inversions
(`shared → surface`, `components → surface`) have no baseline: they are zero today, so keeping them
at zero costs nothing.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
PAGES = SRC / "pages"
COMPONENTS = SRC / "components"
BASELINE = Path(__file__).resolve().parent / "surface-imports-baseline.txt"

#: A specifier, in every form that names a module: `from '…'`, `import('…')`, `vi.mock('…')`.
SPECIFIER = re.compile(r"""['"](\.\.?/[^'"]+)['"]""")

#: Not a dependency: a test, or a colocated test helper.
SKIP_SUFFIXES = (".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx")

#: A file directly under `pages/` belongs to no surface. It is still checked, as its own group.
ROOT_GROUP = "(pages root)"


def _sources(folder: Path) -> list[Path]:
    return [
        path
        for path in sorted(folder.rglob("*.ts*"))
        if not any(path.name.endswith(suffix) for suffix in SKIP_SUFFIXES)
    ]


def _resolved(source: Path, spec: str) -> str | None:
    """The specifier as a path under `src/`, or `None` when it leaves `src/`."""
    if not spec.startswith("."):
        return None
    try:
        return str((source.parent / spec).resolve().relative_to(SRC))
    except ValueError:
        return None


def _pages_surface(rel: str) -> str | None:
    """`pages/catalog/model/X.ts` → `catalog`. `None` when the path is not inside a surface."""
    parts = rel.split("/")
    if len(parts) < 3 or parts[0] != "pages":
        return None
    return parts[1]


def surface_edges() -> dict[tuple[str, str], set[str]]:
    """Imports from one surface (or the `pages/` root) into another surface."""
    found: dict[tuple[str, str], set[str]] = {}
    for source in _sources(PAGES):
        parts = source.relative_to(PAGES).parts
        src_group = parts[0] if len(parts) > 1 else ROOT_GROUP
        if src_group == "shared":
            # Checked by `outside_into_surface`, so one file is not reported twice.
            continue
        for spec in SPECIFIER.findall(source.read_text(errors="ignore")):
            resolved = _resolved(source, spec)
            if resolved is None:
                continue
            dst = _pages_surface(resolved)
            if dst is None or dst == src_group or dst == "shared":
                continue
            found.setdefault((src_group, dst), set()).add(str(source.relative_to(SRC)))
    return found


def outside_into_surface(folder: Path) -> dict[str, set[str]]:
    """Imports from a cross-route layer (`pages/shared/`, `components/`) into one surface."""
    found: dict[str, set[str]] = {}
    for source in _sources(folder):
        for spec in SPECIFIER.findall(source.read_text(errors="ignore")):
            resolved = _resolved(source, spec)
            if resolved is None:
                continue
            dst = _pages_surface(resolved)
            if dst is None or dst == "shared":
                continue
            found.setdefault(dst, set()).add(str(source.relative_to(SRC)))
    return found


def load_baseline() -> set[tuple[str, str]]:
    if not BASELINE.exists():
        return set()
    out: set[tuple[str, str]] = set()
    for line in BASELINE.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        src, _, dst = line.partition("->")
        out.add((src.strip(), dst.strip()))
    return out


def main() -> int:
    found = surface_edges()

    if "--update" in sys.argv:
        lines = [
            "# Surface → surface module imports that exist today. This list may only shrink.",
            "# Regenerate only to remove lines: python3 scripts/check-surface-imports.py --update",
            "",
        ]
        lines += [f"{a} -> {b}" for a, b in sorted(found)]
        BASELINE.write_text("\n".join(lines) + "\n")
        print(f"check-surface-imports: baseline written with {len(found)} edge(s)")
        return 0

    known = load_baseline()
    status = 0

    for a, b in sorted(set(found) - known):
        where = "pages" if a == ROOT_GROUP else f"pages/{a}"
        print(
            f"{where} imports pages/{b} — a surface does not import another surface's modules "
            "(move the shared part to pages/shared/ or components/)",
            file=sys.stderr,
        )
        for file in sorted(found[(a, b)]):
            print(f"    {file}", file=sys.stderr)
        status = 1

    for a, b in sorted(known - set(found)):
        print(f"gone: {a} -> {b}  (remove it from {BASELINE.name})", file=sys.stderr)
        status = 1

    for folder, label in ((PAGES / "shared", "pages/shared"), (COMPONENTS, "components")):
        for surface, files in sorted(outside_into_surface(folder).items()):
            print(
                f"{label} imports pages/{surface} — {label} is reused across routes, so an import "
                "from it into one surface makes it route-bound "
                "(small shared values go to pages/shared/)",
                file=sys.stderr,
            )
            for file in sorted(files):
                print(f"    {file}", file=sys.stderr)
            status = 1

    if status == 0:
        print(f"check-surface-imports: OK ({len(known)} known edge(s))")
    return status


if __name__ == "__main__":
    sys.exit(main())
