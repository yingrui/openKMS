"""Text search over an object set, in the syntax the documentation describes.

The documented default is **OR across the words you typed** ("yellow cab" finds objects matching either word), with
quotes for a phrase and `NOT` to exclude. Ours was one `CONTAINS` of the whole string, which is neither: `yellow cab`
only matched the exact adjacency, and "no results" was the usual answer.

This module turns the text into a boolean expression over terms and compiles it to one Cypher predicate. Parentheses,
`AND`/`OR` joins and wildcards are not supported: each is a way to express something the flat OR-of-ANDs below cannot,
and none was asked for yet.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_OPERATOR = re.compile(r"\b(AND|OR|NOT)\b", re.IGNORECASE)


@dataclass(frozen=True)
class Term:
    """One phrase to look for, negated or not."""

    text: str
    negated: bool = False


def parse_search(text: str | None) -> list[list[Term]]:
    """`OR`-separated groups of `AND`-ed terms; a bare sequence is OR, which is the documented default."""
    trimmed = (text or "").strip()
    if not trimmed:
        return []
    # Quotes first: a phrase is one term, and the words inside it are not separated.
    phrases = re.findall(r'"([^"]*)"', trimmed)
    without_phrases = re.sub(r'"[^"]*"', "\x00", trimmed)

    groups: list[list[Term]] = [[]]
    joiner = "OR"
    pending_not = False
    for token in without_phrases.split():
        upper = token.upper()
        if upper in ("AND", "OR"):
            joiner = upper
            continue
        if upper == "NOT":
            pending_not = True
            continue
        word = phrases.pop(0) if token == "\x00" else token
        if not word:
            continue
        term = Term(text=word, negated=pending_not)
        pending_not = False
        if joiner == "AND" and groups[-1]:
            groups[-1].append(term)
        else:
            groups.append([term]) if groups[-1] else groups[-1].append(term)
        joiner = "OR"
    return [group for group in groups if group]


def _field_match(alias: str, key: str, props: list[str] | None) -> str:
    """`CONTAINS` over one alias's properties — the declared ones, or all of them when nothing is declared."""
    if props is None:
        return f"any(k IN keys({alias}) WHERE toLower(toString({alias}[k])) CONTAINS ${key})"
    if not props:
        # A type that declares nothing searchable matches nothing: better than scanning every field by accident.
        return "false"
    names = ", ".join("'" + name.replace("'", "\\'") + "'" for name in props)
    return f"any(k IN [{names}] WHERE toLower(toString({alias}[k])) CONTAINS ${key})"


def search_clause(
    text: str | None,
    *,
    link_info: dict[str, tuple[str, str]] | None = None,
    own_props: list[str] | None = None,
    linked_props: dict[str, list[str]] | None = None,
) -> tuple[str, dict]:
    """A Cypher predicate over `n`, and its parameters. Empty text means no predicate.

    A line whose only text is a uuid is not findable by the distributor's name — so a term also matches one hop away,
    over the links touching the queried type. That is the difference between "search this set" and "search the columns
    of this table": the reader is looking for 深圳鼎盛, not for `ed9afd02-…`.

    `own_props` / `linked_props` narrow the search to the fields a type says are worth searching. Neither is a filter:
    a term is still OR-ed across fields and links. Without them every property of the node is scanned — correct but
    slow, and it makes a `city` column answer for the object's name.
    """
    groups = parse_search(text)
    if not groups:
        return "", {}
    params: dict = {}
    group_clauses: list[str] = []
    for group in groups:
        term_clauses: list[str] = []
        for term in group:
            key = f"s_{len(params)}"
            params[key] = term.text.lower()
            contains = _field_match("n", key, own_props)
            for link, (rel, direction) in (link_info or {}).items():
                arrow = f"-[:{rel}]->" if direction == "out" else f"<-[:{rel}]-"
                contains += (
                    f" OR EXISTS {{ MATCH (n){arrow}(m) "
                    f"WHERE {_field_match('m', key, (linked_props or {}).get(link))} }}"
                )
            contains = f"({contains})"
            term_clauses.append(f"(NOT {contains})" if term.negated else contains)
        group_clauses.append("(" + " AND ".join(term_clauses) + ")")
    return "(" + " OR ".join(group_clauses) + ")", params
