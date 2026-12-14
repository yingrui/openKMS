import { describe, expect, it } from 'vitest';
import { fromWireCondition, toWireCondition, type ConditionDraft } from './conditionForm';

/**
 * The form and the wire are two spellings of one condition. A kind added to one direction and forgotten in the
 * other does not throw: the clause silently falls back to "a property comparison with no property", which is what
 * a `traverse` rule showed — and saving it would have rewritten the rule.
 */
const KINDS: ConditionDraft[] = [
  { match: 'all', conditions: [{ kind: 'field', field: 'amount', op: '>=', value: 100 }] },
  { match: 'all', conditions: [{ kind: 'exists', link: 'ofPortfolio' }] },
  {
    match: 'all',
    conditions: [{ kind: 'count', link: 'ofPortfolio', agg: 'count', op: '>=', value: 2 }],
  },
  {
    match: 'all',
    conditions: [{ kind: 'sum', link: 'ofPortfolio', field: 'amount', agg: 'sum', op: '>=', value: 10 }],
  },
  {
    match: 'any',
    conditions: [
      {
        kind: 'path',
        linkChain: [
          { link: 'lineOfScenario', where: { field: 'is_selected', op: '=', value: 'true' } },
          { link: 'allocates' },
        ],
        agg: 'count',
        op: '>=',
        value: 1,
      },
    ],
  },
  {
    match: 'all',
    conditions: [
      { kind: 'traverse', link: 'prevCycle', maxHops: 3, agg: 'count', op: '>=', value: 1 },
    ],
  },
];

describe('condition round trip', () => {
  it.each(KINDS.map((draft, index) => [index, draft] as const))(
    'kind survives form → wire → form (case %i)',
    (_index, draft) => {
      const back = fromWireCondition(toWireCondition(draft));
      expect(back.match).toBe(draft.match);
      expect(back.conditions).toHaveLength(draft.conditions.length);
      const before = draft.conditions[0];
      const after = back.conditions[0];
      expect(after.kind).toBe(before.kind);
      if (before.kind === 'traverse') {
        expect(after.maxHops).toBe(before.maxHops);
        expect(after.link).toBe(before.link);
      }
      if (before.kind === 'path') {
        expect(after.linkChain?.map((hop) => hop.link)).toEqual(
          before.linkChain?.map((hop) => hop.link),
        );
        expect(after.linkChain?.[0]?.where).toEqual(before.linkChain?.[0]?.where);
      }
    },
  );
});
