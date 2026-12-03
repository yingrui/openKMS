"""Cypher fragments that more than one builder needs.

Three places walk a link from an object to its neighbour: a condition on a linked property, a keyword that may match one
hop away, and a chart of a neighbour's property. Each of them wrote `-[:REL]->` / `<-[:REL]-` by hand, and the direction
is the one fact that a mistake in cannot be seen — it silently answers about the wrong side of the link.
"""

from __future__ import annotations


def arrow_for(link: str, link_info: dict[str, tuple[str, str]] | None) -> str:
    """`-[:REL]->` when the queried type is the link's source, `<-[:REL]-` when it is the target.

    `link_info` maps a link api name to `(rel_type, "out" | "in")`; a name it does not know is the caller's error, and
    the message belongs there — the callers say which object type they were reading.
    """
    rel, direction = (link_info or {})[link]
    return f"-[:{rel}]->" if direction == "out" else f"<-[:{rel}]-"


def field_match(alias: str, key: str, props: list[str] | None, *, prefix: bool = False) -> str:
    """A text test over one alias's properties — the declared ones, or all of them when nothing is declared.

    `prefix` is the `term*` wildcard: it matches the start of a value ("terminal" for "term") instead of anywhere in it.
    """
    compare = "STARTS WITH" if prefix else "CONTAINS"
    if props is None:
        return f"any(k IN keys({alias}) WHERE toLower(toString({alias}[k])) {compare} ${key})"
    if not props:
        # A type that declares nothing searchable matches nothing: better than scanning every field by accident.
        return "false"
    names = ", ".join("'" + name.replace("'", "\\'") + "'" for name in props)
    return f"any(k IN [{names}] WHERE toLower(toString({alias}[k])) {compare} ${key})"
