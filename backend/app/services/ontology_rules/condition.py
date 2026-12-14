"""A rule's condition, compiled to Cypher — one place that knows which shapes are allowed.

The condition is JSON that a person edits in a form. Three shapes, no nesting:

* ``field``     — compare a property of the rule's own scope object
* ``exists``    — one hop along a link, optionally with a filter on the far end
* ``aggregate`` — count/sum over one hop, optionally filtered

Everything that ends up as *Cypher text* (property names, relationship types, labels) is validated
against a strict pattern and can only come from the rule or the link type's stored names — values
always travel as parameters. A rule author cannot write a query, so the cost of a rule is knowable
before it runs: this module also reports which properties it reads and what it has to collect.

MVP supports two aggregates, ``count`` and ``sum``. ``avg``/``min``/``max`` need list set-functions
Cypher does not have without a plugin; adding them later is a change here, not a change of shape.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, Mapping, Sequence

#: Names here are Chinese as often as not ("投保", "客户等级"), so the check cannot be an ASCII
#: identifier pattern. Every name that reaches Cypher is wrapped in backticks, which leaves exactly one
#: character able to break out of it: the backtick itself. Dotted names stay literal (``kpis.fill_rate``
#: is one flattened property), which is why the dot is allowed inside.
_NAME_FORBIDDEN = ("`", "\n", "\r", "\x00")
_MAX_NAME_LEN = 128

#: Comparison operators a condition may use. ``in``/``is_null`` are handled separately because their
#: right-hand side is not a single value.
_OPS = {"=": "=", "!=": "<>", ">": ">", ">=": ">=", "<": "<", "<=": "<="}
_AGGREGATES = ("count", "sum")
_MATCHES = ("all", "any")
_KINDS = ("field", "exists", "aggregate", "path", "traverse")

#: An explicit chain is a fixed pattern — every link and its type is known — so it can be longer than a variable
#: length walk. Four is where a business question stops ("the supplier of the supplier of …"); beyond that the answer
#: is a hierarchy, not a chain, and belongs in the model.
MAX_HOPS = 4

#: A variable-length walk over one composable relation. Bounded at 3 because `*1..n` multiplies by fan-out per hop
#: and a cycle would mean every hop can revisit the whole component.
MAX_TRAVERSE_HOPS = 3

#: Values that mean "relative to now", resolved when the query is built.
_RELATIVE_VALUES = ("today", "now")


class ConditionError(ValueError):
    """The condition is not one of the shapes this module compiles. The message names the offender."""


@dataclass(frozen=True)
class LinkMeta:
    """What compiling a hop needs to know about a link type."""

    rel_type: str
    target_label: str
    #: The far end's identity property, used to report *which* objects triggered a match.
    target_id_field: str
    #: The two type ids, so a chain can be checked for "does this even connect".
    source_type_id: str | None = None
    target_type_id: str | None = None
    #: Declared composable. A chain may repeat a link only when it is; that is the one reader of the flag.
    is_transitive: bool = False


@dataclass(frozen=True)
class _Hop:
    """A link, resolved to the three quoted names Cypher needs — plus the type ids a chain is checked against."""

    rel: str
    label: str
    id_field: str
    source_type_id: str | None = None
    target_type_id: str | None = None
    is_transitive: bool = False


@dataclass(frozen=True)
class CompiledCondition:
    """A condition as Cypher: a boolean over ``n``, its parameters, and what it touched."""

    where: str
    params: dict[str, Any]
    #: Properties of the scope object the condition reads (for "who may run this" and cost).
    reads: tuple[str, ...]
    #: ``[(rel_type, label, id_field, filter_expr), …]`` — what a hit is made of.
    hops: tuple[dict[str, str], ...] = ()
    #: One expression per hop that yields the matching far-end ids, for the hit list shown to a reader.
    provenance: tuple[str, ...] = ()

    def provenance_for(self, node_var: str = "n") -> list[str]:
        """The collected id expressions, ready to append to the RETURN of the evaluation query."""
        return [expr.replace("$NODE", node_var) for expr in self.provenance]


def _quote(value: Any, what: str) -> str:
    """Backtick-quote a name for Cypher, refusing what could break out of the quotes."""
    if not isinstance(value, str) or not value.strip():
        raise ConditionError(f"{what} must be property name text, got {value!r}")
    if len(value) > _MAX_NAME_LEN or any(ch in value for ch in _NAME_FORBIDDEN):
        raise ConditionError(f"{what} must be property name text without a backtick or newline, got {value!r}")
    return f"`{value}`"


def _require_name(value: Any, what: str) -> str:
    """Validate a property name and return it quoted."""
    return _quote(value, f"{what} must be a property name")


def _require_label(value: Any, what: str) -> str:
    """Validate a label / relationship type and return it quoted."""
    return _quote(value, f"{what} must be a label name")


class _Compiler:
    def __init__(self, links: Mapping[str, LinkMeta], *, prefix: str = "p") -> None:
        self._links = links
        self._prefix = prefix
        self._params: dict[str, Any] = {}
        self._reads: list[str] = []
        self._hops: list[dict[str, str]] = []
        self._provenance: list[str] = []

    # -- parameters ---------------------------------------------------------------------------
    def _param(self, value: Any) -> str:
        name = f"{self._prefix}{len(self._params)}"
        self._params[name] = self._literal(value)
        return f"${name}"

    @staticmethod
    def _literal(value: Any) -> Any:
        if value in _RELATIVE_VALUES:  # `in` on a string list would also match "t" substrings
            today = date.today().isoformat()
            if value == "today":
                return today
            return datetime.now(timezone.utc).isoformat()
        return value

    # -- pieces -------------------------------------------------------------------------------
    def _link(self, name: Any) -> _Hop:
        if not isinstance(name, str) or name not in self._links:
            raise ConditionError(f"unknown link {name!r}; a condition may only hop along a link type")
        meta = self._links[name]
        return _Hop(
            rel=_require_label(meta.rel_type, "link relationship type"),
            label=_require_label(meta.target_label, "link target label"),
            id_field=_quote(meta.target_id_field, "link target identity"),
            source_type_id=meta.source_type_id,
            target_type_id=meta.target_type_id,
            is_transitive=meta.is_transitive,
        )

    def _compare(self, left: str, op: Any, value: Any) -> str:
        if op not in _OPS:
            raise ConditionError(f"operator must be one of {sorted(_OPS)}, got {op!r}")
        return f"{left} {_OPS[op]} {self._param(value)}"

    def _hop_predicate(self, where: Any, node: str) -> str:
        """The optional filter on one hop, as a predicate over that hop's node (empty when absent)."""
        if where is None:
            return ""
        if isinstance(where, list):
            if len(where) != 1:
                raise ConditionError("a hop filter is one comparison; split the rule instead")
            where = where[0]
        if not isinstance(where, dict):
            raise ConditionError("a hop filter must be an object with field/op/value")
        unknown = set(where) - {"field", "op", "value"}
        if unknown:
            raise ConditionError(f"a hop filter does not take {sorted(unknown)}")
        field_name = _require_name(where.get("field"), "hop filter field")
        return self._compare(f"{node}.{field_name}", where.get("op"), where.get("value"))

    def _far_where(self, where: Any, node: str = "m") -> str:
        predicate = self._hop_predicate(where, node)
        return f" WHERE {predicate}" if predicate else ""

    def _hop_list(self, hop: _Hop, far_where: str, value_expr: str = "m") -> str:
        return f"[(n)-[:{hop.rel}]->(m:{hop.label}){far_where} | {value_expr}]"

    def _record_hop(self, hop: _Hop, far_where: str) -> None:
        self._hops.append(
            {"rel_type": hop.rel, "label": hop.label, "id_field": hop.id_field, "filter": far_where.strip()}
        )
        self._provenance.append(
            f"[(n)-[:{hop.rel}]->(m:{hop.label}){far_where} | toString(m.{hop.id_field})]"
        )

    # -- shapes -------------------------------------------------------------------------------
    def condition(self, item: Any) -> str:
        if not isinstance(item, dict):
            raise ConditionError("each condition must be an object")
        kind = item.get("kind")
        if kind not in _KINDS:
            raise ConditionError(f"condition kind must be one of {list(_KINDS)}, got {kind!r}")
        if kind == "field":
            return self._field(item)
        if kind == "exists":
            return self._exists(item)
        if kind == "path":
            return self._path(item)
        if kind == "traverse":
            return self._traverse(item)
        return self._aggregate(item)

    def _field(self, item: dict) -> str:
        unknown = set(item) - {"kind", "field", "op", "value"}
        if unknown:
            raise ConditionError(f"a field condition does not take {sorted(unknown)}")
        name = _require_name(item.get("field"), "field")
        self._reads.append(item.get("field"))
        return self._compare(f"n.{name}", item.get("op"), item.get("value"))

    def _exists(self, item: dict) -> str:
        unknown = set(item) - {"kind", "link", "direction", "where"}
        if unknown:
            raise ConditionError(f"an exists condition does not take {sorted(unknown)}")
        if item.get("direction", "out") != "out":
            raise ConditionError("only outbound hops are supported")
        hop = self._link(item.get("link"))
        far_where = self._far_where(item.get("where"))
        self._record_hop(hop, far_where)
        return f"size({self._hop_list(hop, far_where)}) > 0"

    def _chain(self, item: dict) -> tuple[list[_Hop], list[str], str]:
        """Resolve a chain and check it connects. Returns the hops, their per-hop predicates, and the WHERE clause.

        Each hop may carry its own `where`, applied to the node *reached at that hop* — a search-around filters at
        every step, not only at the end. A clause written before per-hop filters (`links` + one `where`) is migrated
        by `ort7pathhops`; the compiler knows only `hops`.
        """
        steps = item.get("hops")
        if not isinstance(steps, list) or not 1 <= len(steps) <= MAX_HOPS:
            raise ConditionError(f"a path takes 1 to {MAX_HOPS} hops")
        links = []
        for index, step in enumerate(steps):
            if not isinstance(step, dict) or "link" not in step:
                raise ConditionError(f"hop {index + 1} needs a link")
            unknown = set(step) - {"link", "where"}
            if unknown:
                raise ConditionError(f"hop {index + 1} does not take {sorted(unknown)}")
            links.append(step["link"])
        hops = [self._link(name) for name in links]
        for index in range(1, len(hops)):
            previous, current = hops[index - 1], hops[index]
            if previous.target_type_id and current.source_type_id and (
                previous.target_type_id != current.source_type_id
            ):
                raise ConditionError(
                    f"link {index + 1} starts at a different type than link {index} ends at"
                )
        if len(hops) > 1 and len({hop.rel for hop in hops}) == 1:
            # Repeating one relation is "A supplies B supplies C" — only true when the relation is declared
            # composable. Without that, a two-hop `supplies` is a guess, not a reading of the model.
            meta_name = links[0]
            if not hops[0].is_transitive:
                raise ConditionError(
                    f"{meta_name!r} may be followed twice only when it is declared composable"
                )
        predicates = [
            self._hop_predicate(step.get("where"), f"h{index}")
            for index, step in enumerate(steps)
        ]
        # One WHERE inside one pattern comprehension: every hop's predicate, ANDed, over that hop's own node.
        active = [predicate for predicate in predicates if predicate]
        far_where = f" WHERE {' AND '.join(f'({p})' for p in active)}" if active else ""
        return hops, predicates, far_where

    @staticmethod
    def _chain_pattern(hops: list[_Hop], where: str, value_expr: str) -> str:
        steps = "".join(f"-[:{hop.rel}]->(h{index}:{hop.label})" for index, hop in enumerate(hops))
        return f"[(n){steps}{where} | {value_expr}]"

    def _path(self, item: dict) -> str:
        unknown = set(item) - {"kind", "hops", "agg", "field", "op", "value"}
        if unknown:
            raise ConditionError(f"a path condition does not take {sorted(unknown)}")
        agg = item.get("agg", "count")
        if agg not in _AGGREGATES:
            raise ConditionError(f"aggregate must be one of {list(_AGGREGATES)}, got {agg!r}")
        hops, predicates, far_where = self._chain(item)
        last = f"h{len(hops) - 1}"
        self._hops.append(
            {
                "rel_type": hops[-1].rel,
                "label": hops[-1].label,
                "id_field": hops[-1].id_field,
                "filter": far_where.strip(),
            }
        )
        self._provenance.append(
            self._chain_pattern(hops, far_where, f"toString({last}.{hops[-1].id_field})")
        )
        if agg == "count":
            if "field" in item:
                raise ConditionError("count does not take a field")
            return self._compare(
                f"size({self._chain_pattern(hops, far_where, last)})", item.get("op"), item.get("value")
            )
        field_name = _require_name(item.get("field"), "aggregate field")
        values = self._chain_pattern(hops, far_where, f"{last}.{field_name}")
        return self._compare(
            f"reduce(total = 0.0, v IN {values} | total + coalesce(toFloat(v), 0.0))",
            item.get("op"),
            item.get("value"),
        )

    def _traverse(self, item: dict) -> str:
        """`up to N hops of one relation` — the shape a supply chain or a hierarchy actually has."""
        unknown = set(item) - {"kind", "link", "maxHops", "where", "agg", "field", "op", "value"}
        if unknown:
            raise ConditionError(f"a traverse condition does not take {sorted(unknown)}")
        agg = item.get("agg", "count")
        if agg not in _AGGREGATES:
            raise ConditionError(f"aggregate must be one of {list(_AGGREGATES)}, got {agg!r}")
        hop = self._link(item.get("link"))
        if not hop.is_transitive:
            raise ConditionError(
                f"{item.get('link')!r} may be walked more than one hop only when it is declared composable"
            )
        depth = item.get("maxHops", 1)
        if not isinstance(depth, int) or not 1 <= depth <= MAX_TRAVERSE_HOPS:
            raise ConditionError(f"maxHops must be 1 to {MAX_TRAVERSE_HOPS}")
        far_where = self._far_where(item.get("where"))
        pattern = f"-[:{hop.rel}*1..{depth}]->(m:{hop.label})"
        self._hops.append(
            {"rel_type": hop.rel, "label": hop.label, "id_field": hop.id_field, "filter": far_where.strip()}
        )
        self._provenance.append(
            f"[(n){pattern}{far_where} | toString(m.{hop.id_field})]"
        )
        if agg == "count":
            if "field" in item:
                raise ConditionError("count does not take a field")
            return self._compare(
                f"size([(n){pattern}{far_where} | m])", item.get("op"), item.get("value")
            )
        field_name = _require_name(item.get("field"), "aggregate field")
        return self._compare(
            f"reduce(total = 0.0, v IN [(n){pattern}{far_where} | m.{field_name}] "
            "| total + coalesce(toFloat(v), 0.0))",
            item.get("op"),
            item.get("value"),
        )

    def _aggregate(self, item: dict) -> str:
        unknown = set(item) - {"kind", "link", "direction", "where", "agg", "field", "op", "value"}
        if unknown:
            raise ConditionError(f"an aggregate condition does not take {sorted(unknown)}")
        if item.get("direction", "out") != "out":
            raise ConditionError("only outbound hops are supported")
        agg = item.get("agg")
        if agg not in _AGGREGATES:
            raise ConditionError(f"aggregate must be one of {list(_AGGREGATES)}, got {agg!r}")
        hop = self._link(item.get("link"))
        far_where = self._far_where(item.get("where"))
        self._record_hop(hop, far_where)
        if agg == "count":
            if "field" in item:
                raise ConditionError("count does not take a field")
            left = f"size({self._hop_list(hop, far_where)})"
            return self._compare(left, item.get("op"), item.get("value"))
        # sum: rewrite nulls to 0 so one missing premium does not make the whole total unknown
        field_name = _require_name(item.get("field"), "aggregate field")
        values = self._hop_list(hop, far_where, f"m.{field_name}")
        left = f"reduce(total = 0.0, v IN {values} | total + coalesce(toFloat(v), 0.0))"
        return self._compare(left, item.get("op"), item.get("value"))


def compile_condition(
    condition: Any, links: Mapping[str, LinkMeta], *, prefix: str = "p"
) -> CompiledCondition:
    """Compile a stored condition into Cypher. Pure: no database access, no I/O.

    ``prefix`` namespaces the parameters, so two conditions can be compared in one query (preview asks
    "how many match now, how many would match after"). It must be a bare identifier.
    """
    if not isinstance(condition, dict):
        raise ConditionError("condition must be an object with match/conditions")
    unknown = set(condition) - {"match", "conditions"}
    if unknown:
        raise ConditionError(f"condition does not take {sorted(unknown)}")
    match = condition.get("match", "all")
    if match not in _MATCHES:
        raise ConditionError(f"match must be one of {list(_MATCHES)}, got {match!r}")
    items = condition.get("conditions")
    if not isinstance(items, list) or not items:
        raise ConditionError("condition needs at least one entry in conditions")

    if not prefix.isidentifier():
        raise ConditionError(f"parameter prefix must be an identifier, got {prefix!r}")
    compiler = _Compiler(links, prefix=prefix)
    parts = [f"({compiler.condition(item)})" for item in items]
    joiner = " AND " if match == "all" else " OR "
    return CompiledCondition(
        where=joiner.join(parts),
        params=compiler._params,
        reads=tuple(dict.fromkeys(compiler._reads)),
        hops=tuple(compiler._hops),
        provenance=tuple(compiler._provenance),
    )


def link_meta_for(link_type: Any, target_type: Any) -> LinkMeta:
    """Build ``LinkMeta`` from an ORM link type and its target object type.

    Kept here so the caller does not have to know which stored column wins — the same resolution the
    rest of the ontology uses (``neo4j_rel_type`` / ``neo4j_label``), so a rule hops along the same
    relationship the Explorer draws.
    """
    from app.services.ontology_manager.object_neo4j_store import (
        link_rel_type,
        object_label,
        resolve_write_id_columns,
    )

    columns = resolve_write_id_columns(target_type)
    if not columns:
        raise ConditionError(f"link {getattr(link_type, 'name', '?')!r} has no target identity to report")
    return LinkMeta(
        rel_type=link_rel_type(link_type),
        target_label=object_label(target_type),
        target_id_field=columns[0],
        source_type_id=getattr(link_type, "source_object_type_id", None),
        target_type_id=getattr(link_type, "target_object_type_id", None),
        is_transitive=bool(getattr(link_type, "is_transitive", False)),
    )


def describe(condition: Any) -> Sequence[str]:
    """A one-line human summary of a condition, used by list rows and prompt sections.

    Deliberately crude: it reads the same JSON the evaluator does and says the comparisons out loud.
    Whoever needs a precise rendering has the form; this is the sentence in a table.
    """
    if not isinstance(condition, dict):
        return ()
    out: list[str] = []
    for item in condition.get("conditions") or []:
        if not isinstance(item, dict):
            continue
        op, value = item.get("op", ""), item.get("value", "")
        if item.get("kind") == "field":
            out.append(f"{item.get('field')} {op} {value}")
        elif item.get("kind") == "exists":
            out.append(f"{item.get('link')} exists")
        elif item.get("kind") == "traverse":
            out.append(
                f"{item.get('link')}*1..{item.get('maxHops', 1)} {item.get('agg', 'count')} {op} {value}"
            )
        elif item.get("kind") == "path":
            hops = item.get("hops") or []
            subject = " → ".join(str(hop.get("link")) for hop in hops if isinstance(hop, dict))
            if item.get("agg") == "sum":
                subject = f"{subject} · {item.get('field')}"
            out.append(f"{subject} {item.get('agg', 'count')} {op} {value}")
        elif item.get("kind") == "aggregate":
            subject = item.get("link") if item.get("agg") == "count" else item.get("field")
            out.append(f"{subject} {item.get('agg')} {op} {value}")
    return tuple(out)


@dataclass(frozen=True)
class CompiledOutcome:
    """One outcome of a derive rule: when this holds, the property gets this value."""

    compiled: CompiledCondition
    value: str


def compile_outcomes(outcomes: Any, links: Mapping[str, LinkMeta]) -> list[CompiledOutcome]:
    """Compile a derive rule's outcomes in order. The first one that holds wins, so order is the meaning."""
    if not isinstance(outcomes, list) or not outcomes:
        raise ConditionError("a derive rule needs at least one outcome")
    out: list[CompiledOutcome] = []
    for index, outcome in enumerate(outcomes):
        if not isinstance(outcome, dict) or "when" not in outcome or "value" not in outcome:
            raise ConditionError(f"outcome {index} needs `when` and `value`")
        unknown = set(outcome) - {"when", "value"}
        if unknown:
            raise ConditionError(f"outcome {index} does not take {sorted(unknown)}")
        value = outcome["value"]
        if not isinstance(value, str) or not value.strip():
            raise ConditionError(f"outcome {index} needs a non-empty value")
        out.append(
            CompiledOutcome(
                compiled=compile_condition(outcome["when"], links, prefix=f"o{index}_"),
                value=value,
            )
        )
    return out
