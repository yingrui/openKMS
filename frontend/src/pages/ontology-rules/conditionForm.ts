import type { ConditionClause, RuleCondition } from '../../data/ontologyRulesApi';

/*
 * The form's shape, kept out of the component so Fast Refresh keeps working and so the conversion has
 * one home. The form distinguishes `count` from `sum`; the wire does not — both are an `aggregate`
 * clause. One conversion function per direction is all that difference needs.
 */

export type ClauseDraft = Omit<ConditionClause, 'kind'> & {
  kind: 'field' | 'exists' | 'count' | 'sum';
};

export type ConditionDraft = { match: 'all' | 'any'; conditions: ClauseDraft[] };

/**
 * The condition, as a form.
 *
 * Three clause kinds and no nesting — the client shows exactly the shapes the server compiles
 * (`services/ontology_manager/rules/condition.py`). A fourth shape added there must be added here, and
 * the server refuses anything it does not know, so a stale form fails loudly instead of silently.
 */
/** Turn the form's `count`/`sum` kinds into the wire shape the server compiles. */
export function toWireCondition(value: ConditionDraft): RuleCondition {
  return {
    match: value.match,
    conditions: value.conditions.map((clause) => {
      if (clause.kind === 'count' || clause.kind === 'sum') {
        return {
          kind: 'aggregate',
          link: clause.link,
          agg: clause.kind,
          field: clause.kind === 'sum' ? clause.field : undefined,
          op: clause.op,
          value: numeric(clause.value),
          where: clause.where,
        };
      }
      if (clause.kind === 'exists') {
        return { kind: 'exists', link: clause.link, where: clause.where };
      }
      return { kind: 'field', field: clause.field, op: clause.op, value: numeric(clause.value) };
    }),
  };
}

/** The server compares numbers as numbers; a form always hands over strings. */
function numeric(value: unknown): string | number {
  if (typeof value === 'number') return value;
  const text = String(value ?? '').trim();
  if (text === 'today' || text === 'now') return text;
  return text !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}

/** The stored condition back into the form's clause kinds. */
export function fromWireCondition(value: RuleCondition | null): ConditionDraft {
  if (!value || !Array.isArray(value.conditions) || value.conditions.length === 0) {
    return { match: 'all', conditions: [{ kind: 'field', field: '', op: '=', value: '' }] };
  }
  return {
    match: value.match === 'any' ? 'any' : 'all',
    conditions: value.conditions.map((clause) => {
      if (clause.kind === 'aggregate') {
        return {
          kind: clause.agg === 'sum' ? 'sum' : 'count',
          link: clause.link,
          field: clause.field,
          op: clause.op,
          value: clause.value,
          where: clause.where,
        };
      }
      if (clause.kind === 'exists') {
        return { kind: 'exists', link: clause.link, where: clause.where };
      }
      return { kind: 'field', field: clause.field, op: clause.op, value: clause.value };
    }),
  };
}
