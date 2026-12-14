import type { ConditionClause, RuleCondition } from '../../data/ontologyRulesApi';

/*
 * The form's shape, kept out of the component so Fast Refresh keeps working and so the conversion has one
 * home. The form distinguishes `count` from `sum`; the wire does not — both are an `aggregate` clause. And a
 * chain is a `path` on the wire, drawn here as "two links" with its own count.
 */

export type ClauseDraft = {
  kind: 'field' | 'exists' | 'count' | 'sum' | 'path' | 'traverse';
  field?: string;
  link?: string;
  /** For `path`: the hops, in order (1–4), each a link and an optional filter on the node it reaches. */
  linkChain?: { link: string; where?: { field: string; op: string; value: string | number } }[];
  /** For `traverse`: hops of the one composable relation (1–3). */
  maxHops?: number;
  agg?: 'count' | 'sum';
  op?: string;
  value?: string | number;
  where?: { field: string; op: string; value: string | number };
};

export type ConditionDraft = { match: 'all' | 'any'; conditions: ClauseDraft[] };

/** Turn the form's clause kinds into the wire shapes the server compiles. */
export function toWireCondition(value: ConditionDraft): RuleCondition {
  return {
    match: value.match,
    conditions: value.conditions.map((clause): ConditionClause => {
      if (clause.kind === 'traverse') {
        return {
          kind: 'traverse',
          link: clause.link,
          maxHops: Number(clause.maxHops ?? 1),
          agg: clause.agg === 'sum' ? 'sum' : 'count',
          field: clause.agg === 'sum' ? clause.field : undefined,
          op: clause.op,
          value: numeric(clause.value),
          where: clause.where,
        };
      }
      if (clause.kind === 'path') {
        const chain = clause.linkChain ?? [];
        return {
          kind: 'path',
          hops: chain.map((hop) => ({ link: hop.link, ...(hop.where ? { where: hop.where } : {}) })),
          agg: clause.agg === 'sum' ? 'sum' : 'count',
          field: clause.agg === 'sum' ? clause.field : undefined,
          op: clause.op,
          value: numeric(clause.value),
          where: clause.where,
        };
      }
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

/** The stored condition back into the form's clause kinds. */
export function fromWireCondition(value: RuleCondition | null): ConditionDraft {
  if (!value || !Array.isArray(value.conditions) || value.conditions.length === 0) {
    return { match: 'all', conditions: [{ kind: 'field', field: '', op: '=', value: '' }] };
  }
  return {
    match: value.match === 'any' ? 'any' : 'all',
    conditions: value.conditions.map((clause): ClauseDraft => {
      if (clause.kind === 'traverse') {
        return {
          kind: 'traverse',
          link: clause.link,
          maxHops: clause.maxHops ?? 1,
          agg: clause.agg === 'sum' ? 'sum' : 'count',
          field: clause.field,
          op: clause.op,
          value: clause.value,
          where: clause.where,
        };
      }
      if (clause.kind === 'path') {
        return {
          kind: 'path',
          linkChain: (clause.hops ?? []).map((hop) => ({ link: hop.link ?? '', where: hop.where })),
          agg: clause.agg === 'sum' ? 'sum' : 'count',
          field: clause.field,
          op: clause.op,
          value: clause.value,
          where: clause.where,
        };
      }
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

/** The server compares numbers as numbers; a form always hands over strings. */
function numeric(value: unknown): string | number {
  if (typeof value === 'number') return value;
  const text = String(value ?? '').trim();
  if (text === 'today' || text === 'now') return text;
  return text !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}
