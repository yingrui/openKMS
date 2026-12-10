#!/usr/bin/env python3
"""Guardrail: a table card holds a table, and nothing else.

Two layouts shipped from the same mistake — a toolbar put inside the card that holds the grid, which then needed a
negative-margin bleed to get the grid back to the card's edges (`.dataset-detail-data`), and a row count printed in that
toolbar beside a pager that already said the same number. Both were fixed by moving the controls above the card and letting
the card be the table.

The mistake is recognisable, and that is what this checks:

1. **A bleed around a table.** A stylesheet that cancels padding with a negative margin *and* styles `.ds-table`. That
   combination only exists to push a table out of a card it should not have been in.
2. **Something before the table inside its card.** A `ds-table-wrap` block whose content starts with an element other than
   the table — loading, error and empty states excepted, because those replace the table rather than sit above it.

Usage: check-table-cards.py [--list]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"

#: A state that stands in for the table: it belongs inside the card.
STATE_ELEMENT = re.compile(r"loading|error|empty|skeleton|spinner", re.I)
WRAP = re.compile(r'<div className=\{?[`"]ds-table-wrap[^`"]*[`"]\}?')
DIV_OPEN = re.compile(r"<div\b")
NEGATIVE_MARGIN = re.compile(r"margin[^;{}]*calc\(-1 \*")
STYLES_TABLE = re.compile(r"\.ds-table(?:-wrap)?\b")


def bleed_sheets() -> list[str]:
    out = []
    for path in sorted(SRC.rglob("*.scss")):
        text = path.read_text(encoding="utf-8")
        if NEGATIVE_MARGIN.search(text) and STYLES_TABLE.search(text):
            out.append(f"{path.relative_to(ROOT)}: cancels card padding with a negative margin and styles a table")
    return out


def wrap_block_end(text: str, start: int) -> int:
    """Index of the `</div>` that closes the wrap opened before `start`."""
    depth, i = 1, start
    while i < len(text) and depth:
        opened = DIV_OPEN.search(text, i)
        closed = text.find("</div>", i)
        if opened and (closed == -1 or opened.start() < closed):
            depth += 1
            i = opened.end()
        elif closed != -1:
            depth -= 1
            i = closed + len("</div>")
        else:
            return -1
    return i


def toolbar_in_card() -> list[str]:
    out = []
    for path in sorted(SRC.rglob("*.tsx")):
        text = path.read_text(encoding="utf-8")
        for match in WRAP.finditer(text):
            end = wrap_block_end(text, match.end())
            block = text[match.end(): end if end > 0 else len(text)]
            table_at = block.find("<table")
            if table_at < 0:
                continue
            before = block[:table_at]
            first = re.search(r"<(div|span|p|section|button)\b[^>]*", before)
            if not first or STATE_ELEMENT.search(first.group(0)):
                continue
            line = text[: match.start()].count("\n") + 1
            out.append(f"{path.relative_to(ROOT)}:{line}: the card starts with {first.group(0)[:60]} before the table")
    return out


def main() -> int:
    problems = bleed_sheets() + toolbar_in_card()
    if "--list" in sys.argv:
        for problem in problems:
            print(problem)
        return 0 if not problems else 1
    if problems:
        for problem in problems:
            print(f"check-table-cards: {problem}", file=sys.stderr)
        print(
            f"check-table-cards: {len(problems)} table card(s) holding something other than a table",
            file=sys.stderr,
        )
        return 1
    print("check-table-cards: OK (the card is the table)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
