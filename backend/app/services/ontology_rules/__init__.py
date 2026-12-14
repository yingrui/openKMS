"""Ontology rules: a business judgement stored as data, evaluated against ontology instances.

An ontology type says what an object *is*; a rule says what counts as, for example, a high-value
customer. The distinction matters because they have different lifecycles — a type changes with a
migration and a review, a rule changes on a Tuesday afternoon and carries an owner.

See `tmp/plan/ontology-rules-app.md` for the design and `docs/research/ant-spg-kag.md` for why the
rules are declarative rather than a plugin point.
"""

from app.services.ontology_rules.condition import (
    CompiledOutcome,
    CompiledCondition,
    ConditionError,
    LinkMeta,
    compile_outcomes,
    compile_condition,
    describe,
    link_meta_for,
)

__all__ = [
    "CompiledOutcome",
    "CompiledCondition",
    "ConditionError",
    "LinkMeta",
    "compile_outcomes",
    "compile_condition",
    "describe",
    "link_meta_for",
]
