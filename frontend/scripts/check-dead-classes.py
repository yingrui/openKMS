#!/usr/bin/env python3
"""Guardrail: a stylesheet rule that styles nothing.

CSS only rots in one direction: a component changes, its rules stay, and nothing fails — the sheet
keeps a dead half and the next reader cannot tell which half is real. `EvaluationDatasetDetail.scss`
was 897 lines with 41 top-level rules for classes no page renders. Counting them once is how this
gate exists; the count was 272 blocks across 128 sheets.

A class counts as used when it appears anywhere in `src/**/*.ts(x)` — as a whole token, as the base
of a `--modifier` / `__element` (`.story-finding` is used by `story-finding__meta`), or as the fixed
prefix of a template literal (`` `eval-report-finding--${area}` ``). Rules with `&` are skipped: their
selector is only known in context.

Usage: check-dead-classes.py [--list|--update-baseline|--self-test]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
BASELINE = Path(__file__).resolve().parent / "dead-classes-baseline.txt"

# Classes rendered by a library, not by our JSX: CodeMirror builds `.cm-editor` / `.cm-gutters` at
# runtime, the A2UI renderer its own. They are ours to style and never appear in our sources.
VENDOR_PREFIXES = ("cm-", "a2ui", "monaco")


class Usage:
    """What the sources mention, indexed once.

    The old form ran a regex over the whole source for every class in every sheet — the gate got
    slower as the codebase grew, and at ~3.5 MB of TSX it reached for gigabytes of transient memory.
    One pass over the tokens answers the same questions.
    """

    def __init__(self, code: str) -> None:
        self.tokens = set(re.findall(r"[A-Za-z][A-Za-z0-9_-]*", code))
        # `story-finding__meta` proves `.story-finding` is used: keep every prefix that ends at a
        # `-` / `_` boundary.
        self.bases: set[str] = set()
        for token in self.tokens:
            for boundary in re.finditer(r"[-_]", token):
                self.bases.add(token[: boundary.start()])
        # A template may contain several classes before ${...}; keep each token, not the whole
        # "class-a class-b--" string (which never matches a startswith check).
        self.templates = [
            part
            for t in re.findall(r"`[^`]*\$\{[^`]*`", code)
            for part in t.split("${")[0].split()
            if part
        ]

    def is_used(self, cls: str) -> bool:
        if cls.startswith(VENDOR_PREFIXES):
            return True
        return (
            cls in self.tokens
            or cls in self.bases
            or any(prefix and cls.startswith(prefix) for prefix in self.templates)
        )


def source_usage() -> Usage:
    return Usage(
        "\n".join(path.read_text() for path in [*SRC.rglob("*.tsx"), *SRC.rglob("*.ts")])
    )


def _split_selector(selector: str) -> tuple[list[str], list[str]]:
    """The classes a rule styles, and the ones it only names inside `:has()` / `:not()` / `:is()`.

    `.entity-view__main:has(.domain-model-overview)` was counted as used because the *graph's* class
    is used — so when the main-pane class was renamed and this selector was not, the rule styled
    nothing and the gate said OK. The canvas lost its height chain and the diagram vanished.

    Context classes must exist too (`:has(.typo)` styles nothing either), but neither set may vouch
    for the other.
    """
    head, *rest = selector.split("(", 1)
    subject = re.findall(r"\.([A-Za-z0-9_-]+)", head)
    context = re.findall(r"\.([A-Za-z0-9_-]+)", rest[0]) if rest else []
    return subject, context


def dead_selectors(path: Path, usage: Usage) -> list[str]:
    lines = path.read_text().split("\n")
    found: list[str] = []
    previous = ""
    for line in lines:
        stripped = line.strip()
        if stripped:
            previous_text, previous = previous, stripped
        else:
            previous_text = previous
        if not stripped.startswith(".") or not stripped.endswith("{"):
            continue
        # A selector list spans lines: `.a,\n.b {` — the owning block is the first line.
        if previous_text.rstrip().endswith(","):
            continue
        if "&" in stripped:
            continue
        subject, context = _split_selector(stripped)
        if not subject and not context:
            continue
        # Every group is judged on its own: a used context class may not hide a dead subject class.
        dead = bool(subject) and not any(usage.is_used(c) for c in subject)
        dead = dead or (bool(context) and not any(usage.is_used(c) for c in context))
        if not dead:
            continue
        found.append(stripped[:70])
    return found


def self_test() -> int:
    """The selector rules themselves, on cases that have bitten.

    A checker whose parsing rots is worse than none: it reports OK. `check_module_paths.py` carries
    the same `--self-test` for the same reason.
    """
    cases = [
        # (selector, classes used in TSX, expected dead?)
        (".live {", {"live"}, False),
        (".gone {", {"other"}, True),
        # The bug this rule was written for: the context class is used, the subject is not.
        (".gone:has(.live) {", {"live"}, True),
        (".live:has(.gone) {", {"live"}, True),
        (".live:has(.live2) {", {"live", "live2"}, False),
        # Pseudo-classes without a class argument must not hide the subject.
        (".gone:hover:not(:disabled) {", {"live"}, True),
        (".live:hover {", {"live"}, False),
        # A subject list needs *some* live class, not every one.
        (".live .gone {", {"live"}, False),
    ]
    failures = 0
    for selector, used, expect_dead in cases:
        subject, context = _split_selector(selector)
        dead = bool(subject) and not any(c in used for c in subject)
        dead = dead or (bool(context) and not any(c in used for c in context))
        if dead != expect_dead:
            print(f"check-dead-classes --self-test: {selector} → dead={dead}, expected {expect_dead}", file=sys.stderr)
            failures += 1
    if failures:
        return 1
    print(f"check-dead-classes --self-test: OK ({len(cases)} cases)")
    return 0


def main(argv: list[str]) -> int:
    if "--self-test" in argv:
        return self_test()
    usage = source_usage()
    hits: list[tuple[str, str]] = []
    for sheet in sorted(SRC.rglob("*.scss")):
        for selector in dead_selectors(sheet, usage):
            hits.append((str(sheet.relative_to(ROOT)), selector))

    if "--list" in argv:
        for where, selector in hits:
            print(f"{where}: {selector}")
        return 0

    if "--update-baseline" in argv:
        BASELINE.write_text(
            "# Rules that style nothing — known debt, ratchets down only.\n"
            + "".join(f"{where} {selector}\n" for where, selector in hits)
        )
        print(f"check-dead-classes: baseline updated ({len(hits)} rules)")
        return 0

    allowed = 0
    if BASELINE.is_file():
        allowed = sum(
            1 for line in BASELINE.read_text().splitlines() if line.strip() and not line.startswith("#")
        )

    if len(hits) > allowed:
        for where, selector in hits[:40]:
            print(f"check-dead-classes: {where} {selector} styles nothing — delete it", file=sys.stderr)
        print(f"check-dead-classes: {len(hits)} dead rules, baseline {allowed}", file=sys.stderr)
        return 1

    print(f"check-dead-classes: OK ({len(hits)} dead, baseline {allowed})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
