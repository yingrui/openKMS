"""Text search over an object set: a real grammar, an AST, and a Cypher compiler.

The syntax is the one the documentation describes — words are **OR**-ed by default, `"quoted text"` is one phrase,
`AND` compounds, `NOT` excludes — plus parentheses, which the documentation uses in its own examples
(`("yellow cab" OR "green cab") AND (NOT Manhattan)`).

Two decisions are worth knowing before reading the grammar:

**Negation is a filter on the whole query, not a disjunct.** `突破 OR 规划 NOT CPI` means `(突破 OR 规划) AND NOT CPI`.
As a third OR branch `NOT CPI` would match every object that does not mention CPI — nearly everything — so adding an
exclusion would *increase* the result set. This is what Lucene means by `MUST_NOT`, and it is why `NOT x` alone is a
legitimate query ("everything without x"). The consequence, spelled out in the docs: a negation cannot be confined to
one branch (`(A AND NOT B) OR C` excludes B from the whole thing).

**Juxtaposition is OR**, which is the documented default and therefore unlike most query languages. `a b` is `a OR b`;
`a b AND c` is `a OR (b AND c)`.
"""

from __future__ import annotations

from dataclasses import dataclass, field

# --- AST ------------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Term:
    """One phrase to look for."""

    text: str


@dataclass(frozen=True)
class And:
    nodes: tuple["Node", ...]


@dataclass(frozen=True)
class Or:
    nodes: tuple["Node", ...]


Node = Term | And | Or


@dataclass(frozen=True)
class ParsedSearch:
    """What was typed: the positive expression, and the terms whose absence every result must satisfy."""

    #: `None` when the query is purely negative (`NOT brooklyn`).
    expression: Node | None = None
    excluded: tuple[Node, ...] = field(default_factory=tuple)

    def positive_terms(self) -> list[Term]:
        out: list[Term] = []

        def walk(node: Node | None) -> None:
            if isinstance(node, Term):
                out.append(node)
            elif node is not None:
                for child in node.nodes:
                    walk(child)

        walk(self.expression)
        return out


class SearchSyntaxError(ValueError):
    """The text is not a query: unbalanced parentheses, a dangling operator, an unclosed phrase."""

    def __init__(self, message: str, position: int) -> None:
        super().__init__(f"{message} (at character {position + 1})")
        self.position = position


# --- Lexer ----------------------------------------------------------------------------------------

_OPERATORS = ("AND", "OR", "NOT")
_OPEN, _CLOSE, _TERM = "(", ")", "TERM"


@dataclass(frozen=True)
class _Token:
    kind: str
    text: str
    pos: int


#: A Chinese IME produces these; a reader typing 括号 should not get "no results" for it.
_FULL_WIDTH = {"（": "(", "）": ")", "“": '"', "”": '"'}


def _tokenize(text: str) -> list[_Token]:
    # One-to-one, so an error's character position still points at what the reader typed.
    text = "".join(_FULL_WIDTH.get(char, char) for char in text)
    tokens: list[_Token] = []
    i = 0
    while i < len(text):
        char = text[i]
        if char.isspace():
            i += 1
        elif char == "(":
            tokens.append(_Token(_OPEN, char, i))
            i += 1
        elif char == ")":
            tokens.append(_Token(_CLOSE, char, i))
            i += 1
        elif char == '"':
            end = text.find('"', i + 1)
            if end == -1:
                raise SearchSyntaxError("unclosed quote", i)
            tokens.append(_Token(_TERM, text[i + 1 : end], i))
            i = end + 1
        else:
            start = i
            while i < len(text) and not text[i].isspace() and text[i] not in '()"':
                i += 1
            word = text[start:i]
            upper = word.upper()
            # `AND` is an operator only as a whole word: a term like "android" stays a term.
            tokens.append(_Token(upper if upper in _OPERATORS else _TERM, word, start))
    return tokens


# --- Parser ---------------------------------------------------------------------------------------
#
#   expr    := and_expr ( 'OR' and_expr | and_expr )*      ← juxtaposition is OR
#   and_expr:= atom ( 'AND' atom )*
#   atom    := 'NOT' atom | primary                        ← a negation becomes an exclusion, and yields nothing positive
#   primary := '(' expr ')' | TERM


class _Parser:
    def __init__(self, tokens: list[_Token]) -> None:
        self.tokens = tokens
        self.at = 0
        self.excluded: list[Node] = []

    def peek(self) -> _Token | None:
        return self.tokens[self.at] if self.at < len(self.tokens) else None

    def take(self) -> _Token:
        token = self.tokens[self.at]
        self.at += 1
        return token

    def parse(self) -> ParsedSearch:
        if not self.tokens:
            return ParsedSearch()
        expression = self.expr()
        rest = self.peek()
        if rest is not None:
            raise SearchSyntaxError(f"unexpected {rest.text!r}", rest.pos)
        return ParsedSearch(expression=expression, excluded=tuple(self.excluded))

    def expr(self) -> Node | None:
        nodes = [self.and_expr()]
        while True:
            token = self.peek()
            if token is None or token.kind == _CLOSE:
                break
            if token.kind == "OR":
                self.take()
            # Otherwise the next token starts another operand: juxtaposition is OR.
            nodes.append(self.and_expr())
        kept = [node for node in nodes if node is not None]
        if not kept:
            return None
        return kept[0] if len(kept) == 1 else Or(tuple(kept))

    def and_expr(self) -> Node | None:
        nodes = [self.atom()]
        while self.peek() is not None and self.peek().kind == "AND":
            operator = self.take()
            if self.peek() is None:
                raise SearchSyntaxError("AND at the end of the query", operator.pos)
            nodes.append(self.atom())
        kept = [node for node in nodes if node is not None]
        if not kept:
            return None
        return kept[0] if len(kept) == 1 else And(tuple(kept))

    def atom(self) -> Node | None:
        token = self.peek()
        if token is None:
            raise SearchSyntaxError("the query ends where a term was expected", len(self.tokens))
        if token.kind == "NOT":
            self.take()
            after = self.peek()
            if after is None:
                raise SearchSyntaxError("NOT must be followed by a term", token.pos)
            negated = self.atom()
            if negated is None:
                raise SearchSyntaxError("NOT must be followed by a term", token.pos)
            self.excluded.append(negated)
            return None
        if token.kind in ("AND", "OR"):
            raise SearchSyntaxError(f"{token.text} needs a term before it", token.pos)
        if token.kind == _CLOSE:
            raise SearchSyntaxError("unmatched ')'", token.pos)
        return self.primary()

    def primary(self) -> Node | None:
        token = self.take()
        if token.kind == _OPEN:
            if self.peek() is not None and self.peek().kind == _CLOSE:
                raise SearchSyntaxError("empty parentheses", token.pos)
            before = len(self.excluded)
            inner = self.expr()
            closing = self.peek()
            if closing is None or closing.kind != _CLOSE:
                raise SearchSyntaxError("unclosed '('", token.pos)
            self.take()
            # `(NOT x)` is legitimate — the documentation's own example — and contributes nothing positive.
            if inner is None and len(self.excluded) == before:
                raise SearchSyntaxError("empty parentheses", token.pos)
            return inner
        if not token.text:
            # `""` is an empty phrase: it would match everything.
            raise SearchSyntaxError("empty phrase", token.pos)
        return Term(text=token.text)


def parse_search(text: str | None) -> ParsedSearch:
    """Parse the documented syntax into an AST plus its global exclusions."""
    return _Parser(_tokenize(text or "")).parse()


# --- Compiler -------------------------------------------------------------------------------------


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
    parsed = parse_search(text)
    if parsed.expression is None and not parsed.excluded:
        return "", {}
    params: dict = {}

    def contains_of(term: Term) -> str:
        key = f"s_{len(params)}"
        params[key] = term.text.lower()
        contains = _field_match("n", key, own_props)
        for link, (rel, direction) in (link_info or {}).items():
            arrow = f"-[:{rel}]->" if direction == "out" else f"<-[:{rel}]-"
            contains += (
                f" OR EXISTS {{ MATCH (n){arrow}(m) "
                f"WHERE {_field_match('m', key, (linked_props or {}).get(link))} }}"
            )
        return f"({contains})"

    def compile_node(node: Node) -> str:
        if isinstance(node, Term):
            return contains_of(node)
        joiner = " AND " if isinstance(node, And) else " OR "
        return "(" + joiner.join(compile_node(child) for child in node.nodes) + ")"

    clauses: list[str] = []
    if parsed.expression is not None:
        clauses.append(compile_node(parsed.expression))
    # Exclusions hold for the whole query, not for one of its branches.
    clauses.extend(f"(NOT {compile_node(node)})" for node in parsed.excluded)
    return " AND ".join(clauses), params
