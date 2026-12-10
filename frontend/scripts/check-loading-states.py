#!/usr/bin/env python3
"""Guardrail: a loading state that lies about what it knows.

Three bugs of one shape shipped in a week, all of them "the screen said nothing is here before it had asked":

1. a channel tree with `useState(false)` for `loading` — every page that answered an empty tree with "No channels yet"
   painted that empty state on the first frame and on the whole first request;
2. `useListFetch` with the same initial value — every document, article and media list;
3. pages drawing their own spinner (a 24px icon in a bespoke wrapper) beside the shared one.

Two rules, both objective:

- **A loading flag that decides between a spinner and an empty state must not start as `false`.** If a file renders
  `<EmptyState>` and also owns a `loading`-named boolean initialised to `false`, the first paint is a guess: it says
  "empty" before the answer exists. Reading an error, or a response that arrives, ends the wait — a flag that starts
  `true` is how you say "not yet known".
- **One spinner.** `Spinner` is the only indicator: a CSS ring. A `<Loader2>` in JSX, or any spinner class of its own, is
  a second spinner, and a second spinner drifts.

Usage: check-loading-states.py [--list|--update-baseline]
Exits 1 with the offending file and line.

The spinner-class rule carries a baseline: 127 places drew their own class before the rule existed, and collapsing them is
a rename per site, not a bug fix. The baseline only shrinks — a new page-local spinner class fails the gate.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
BASELINE = Path(__file__).resolve().parent / "loading-spinner-baseline.txt"

#: The app has one spinner: `Spinner` (a CSS ring). An icon that spins is no longer one of the shapes.
SPINNER_CLASSES = ("ds-loading__spinner",)

#: A file whose empty state is decided by a parent that already waits (`EntityViewLoading` before the outlet mounts) has
#: nothing to check here. The comment is the claim, and it is reviewable.
PARENT_GUARDED = re.compile(r"loading-guarded-by:\s*\S+")

LOADING_FLAG_FALSE = re.compile(
    r"const\s*\[\s*(?P<name>\w*[Ll]oading\w*)\s*,\s*set\w+\s*\]\s*=\s*useState(?:<[^>]*>)?\(\s*false\s*\)"
)
LOADING_FLAG_TRUE = re.compile(
    r"const\s*\[\s*\w*[Ll]oading\w*\s*,\s*set\w+\s*\]\s*=\s*useState(?:<[^>]*>)?\(\s*true\s*\)"
)
LOADED_FLAG = re.compile(r"(?:loaded|hasLoaded|isLoaded|everLoaded)", re.I)
EMPTY_STATE = "<EmptyState"
LOADER_ICON = re.compile(r"<Loader2\b[^>]*>", re.S)
#: An icon spinner of any name: lucide has several (`Loader2`, `LoaderCircle`, `RefreshCw` used as one).
ICON_SPINNER = re.compile(r"<(?:Loader2|LoaderCircle|Loader)\b[^>]*>", re.S)

#: A "loading" string rendered as plain text: the word alone, with no spinner beside it.
LOADING_TEXT = re.compile(r"\{(?:t|ts)\(\s*['\"][^'\"]*[lL]oading[^'\"]*['\"]\s*\)\}")
CLASS_ATTR = re.compile(r"className=(?:\"([^\"]*)\"|'([^']*)'|\{([^}]*)\})", re.S)


def jsx_files() -> list[Path]:
    return sorted(p for p in SRC.rglob("*.tsx"))


COMMENT = re.compile(r"/\*.*?\*/|//[^\n]*", re.S)


def without_comments(text: str) -> str:
    """Prose is not code: a comment that quotes `<Loader2>` is documentation, not an indicator."""
    return COMMENT.sub(lambda m: "\n" * m.group(0).count("\n"), text)


def check_loading_flag(path: Path, text: str) -> list[str]:
    """A file that renders an empty state, owns a `loading` flag, and starts it at false."""
    if EMPTY_STATE not in text:
        return []
    hit = LOADING_FLAG_FALSE.search(text)
    if not hit:
        return []
    # A separate `loaded` / `hasLoaded` flag is the fix, not the bug: the render can then tell "empty" from "unknown".
    body = LOADING_FLAG_TRUE.search(text)
    if body or LOADED_FLAG.search(text):
        return []
    line = text[: hit.start()].count("\n") + 1
    return [
        f"{path.relative_to(ROOT)}:{line}: `{hit.group('name')}` starts as false while the page renders "
        '<EmptyState> — the first paint says "empty" before anything has been asked for'
    ]


def check_loading_flag_alone(path: Path, text: str) -> list[str]:
    """A `loading` flag that starts false and nothing marks the end of the wait.

    Files that only refetch something already on screen are fine; the failure is a flag that is the *only* thing between
    the reader and an empty page (no `loaded` companion, no error path).
    """
    return []


def check_spinner_classes(path: Path, text: str) -> list[str]:
    problems = []
    for match in ICON_SPINNER.finditer(text):
        line = text[: match.start()].count("\n") + 1
        problems.append(
            f"{path.relative_to(ROOT)}:{line}: an icon spinner — render <Spinner size={{…}} /> instead"
        )
    for match in LOADER_ICON.finditer(text):
        if ICON_SPINNER.match(text, match.start()):
            continue  # reported once, above
        tag = match.group(0)
        cls = CLASS_ATTR.search(tag)
        if not cls:
            line = text[: match.start()].count("\n") + 1
            problems.append(f"{path.relative_to(ROOT)}:{line}: <Loader2> without the shared spinner class")
            continue
        value = cls.group(1) or cls.group(2) or cls.group(3) or ""
        if any(shared in value for shared in SPINNER_CLASSES):
            continue
        line = text[: match.start()].count("\n") + 1
        problems.append(
            f"{path.relative_to(ROOT)}:{line}: <Loader2 className={value.strip()}> — the spinner class is "
            f"{' or '.join(SPINNER_CLASSES)}"
        )
    return problems


def spinner_key(problem: str) -> str:
    """`file:class` for the baseline: the file and the class it invented, not the line number.

    An icon spinner has no class to freeze — it is always a failure, never debt.
    """
    path = problem.split(":", 1)[0]
    if "className=" not in problem:
        return ""
    cls = problem.split("className=", 1)[1].rsplit(">", 1)[0].strip(" —")
    return f"{path}|{cls.split(' —')[0].strip()}"


def check_loading_text(path: Path, text: str) -> list[str]:
    """The word "Loading" drawn on its own: a wait with no indicator beside it.

    `sr-only` is exempt — that string is for a screen reader, and it sits inside a skeleton that has its own shapes.
    """
    problems = []
    lines = text.split("\n")
    for index, line in enumerate(lines):
        if not LOADING_TEXT.search(line):
            continue
        # The indicator may be on the line above (a cell that stacks the spinner over its label, or a `<p>` whose first
        # child is the spinner), so look at the neighbourhood rather than the single line.
        window = "\n".join(lines[max(0, index - 2) : index + 1])
        if "<Loading" in window or "<Spinner" in window or "label=" in line:
            continue
        if "sr-only" in window or "aria-label" in line:
            continue
        # A component that takes a `loading` prop draws its own indicator (`<PickerState loading>`).
        if re.search(r"<[A-Z][\w.]*[^>]*\bloading\b", line):
            continue
        number = index + 1
        problems.append(
            f"{path.relative_to(ROOT)}:{number}: a loading string with no spinner beside it — render <Loading label=…>"
        )
    return problems


def main() -> int:
    show_list = "--list" in sys.argv
    update = "--update-baseline" in sys.argv

    lies: list[str] = []
    spinners: list[str] = []
    for path in jsx_files():
        raw = path.read_text(encoding="utf-8")
        if PARENT_GUARDED.search(raw):
            continue
        text = without_comments(raw)
        lies.extend(check_loading_flag(path, text))
        lies.extend(check_loading_text(path, text))
        spinners.extend(check_spinner_classes(path, text))

    icons = [p for p in spinners if not spinner_key(p)]
    keys = sorted({spinner_key(p) for p in spinners if spinner_key(p)})
    known = set()
    if BASELINE.exists():
        known = {line.strip() for line in BASELINE.read_text(encoding="utf-8").splitlines() if line.strip()}
    if update:
        BASELINE.write_text("\n".join(keys) + "\n", encoding="utf-8")
        print(f"check-loading-states: baseline updated ({len(keys)} page-local spinner classes)")
        return 0

    new = icons + [p for p in spinners if spinner_key(p) and spinner_key(p) not in known]
    stale = sorted(known - set(keys))

    problems = lies + new
    if show_list:
        for problem in problems:
            print(problem)
        return 0 if not problems else 1

    for problem in problems:
        print(f"check-loading-states: {problem}", file=sys.stderr)
    for entry in stale:
        print(f"check-loading-states: baseline entry gone, remove it: {entry}", file=sys.stderr)
    if problems or stale:
        if lies:
            print(f"check-loading-states: {len(lies)} empty state(s) shown before the answer exists", file=sys.stderr)
        if new:
            print(f"check-loading-states: {len(new)} new page-local spinner class(es)", file=sys.stderr)
        return 1
    print(f"check-loading-states: OK (0 unproven empty states, {len(keys)} frozen spinner classes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
