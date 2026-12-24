"""Text handling for extraction: chunking markdown and locating verbatim evidence quotes."""

from __future__ import annotations

from typing import Any

CHUNK_MAX_CHARS = 6000
CHUNK_OVERLAP_CHARS = 300


def split_markdown(
    markdown: str, max_chars: int = CHUNK_MAX_CHARS, overlap: int = CHUNK_OVERLAP_CHARS
) -> list[dict[str, Any]]:
    """Split markdown on headings; oversized sections split on blank lines with a small overlap."""
    text = markdown or ""
    if not text.strip():
        return []
    lines = text.splitlines(keepends=True)
    sections: list[tuple[int, int]] = []
    start = 0
    offset = 0
    for line in lines:
        if line.startswith("#") and offset > start:
            sections.append((start, offset))
            start = offset
        offset += len(line)
    sections.append((start, len(text)))

    chunks: list[dict[str, Any]] = []

    def emit(a: int, b: int) -> None:
        piece = text[a:b]
        if piece.strip():
            chunks.append({"start": a, "end": b, "text": piece})

    for a, b in sections:
        if b - a <= max_chars:
            emit(a, b)
            continue
        piece_start = a
        cursor = a
        while cursor < b:
            window = text[cursor : min(b, cursor + max_chars)]
            next_break = window.rfind("\n\n")
            if next_break <= 0 or cursor + next_break >= b:
                next_break = len(window)
            end = cursor + next_break
            emit(piece_start, end)
            if end >= b:
                break
            piece_start = max(a, end - overlap)
            cursor = end
    return chunks


def _normalized_with_map(text: str) -> tuple[str, list[int]]:
    out: list[str] = []
    index_map: list[int] = []
    previous_space = False
    for i, ch in enumerate(text):
        if ch.isspace():
            if previous_space:
                continue
            out.append(" ")
            index_map.append(i)
            previous_space = True
        else:
            out.append(ch)
            index_map.append(i)
            previous_space = False
    return "".join(out), index_map


def locate_quote(markdown: str, quote: str) -> tuple[int, int] | None:
    """Find `quote` in the source text, tolerating whitespace differences. Returns offsets in `markdown`."""
    needle = (quote or "").strip()
    if not needle:
        return None
    direct = markdown.find(needle)
    if direct >= 0:
        return direct, direct + len(needle)
    norm_text, index_map = _normalized_with_map(markdown)
    norm_needle, _ = _normalized_with_map(needle)
    found = norm_text.find(norm_needle)
    if found < 0 or not norm_needle:
        return None
    start = index_map[found]
    end = index_map[found + len(norm_needle) - 1] + 1
    return start, end
