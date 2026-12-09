import { describe, expect, it } from 'vitest';
import { conditionFor, formatFilter, parseFilterText } from './objectSetCondition';

describe('one condition from the builder', () => {
  it('writes several picked values as one in, and one pick as itself', () => {
    /* Two `eq` chips would be an impossible AND; `in` is what "these two" means. */
    expect(conditionFor('tier', 'eq', ['gold', 'silver'], '')).toBe('tier:in:gold,silver');
    expect(conditionFor('tier', 'eq', ['gold'], '')).toBe('tier:eq:gold');
  });

  it('falls back to what was typed when there is no list to pick from', () => {
    expect(conditionFor('amount', 'gt', [], ' 12 ')).toBe('amount:gt:12');
  });

  it('does not write a value for a null test', () => {
    /* `amount:is_null:` would be a colon trailing nothing; the condition is complete without it. */
    expect(conditionFor('amount', 'is_null', [], '')).toBe('amount:is_null');
    expect(formatFilter('amount', 'is_null', '')).toBe('amount:is_null');
  });

  it('reads a null test back out of a chip', () => {
    expect(parseFilterText('amount:is_null')).toEqual({
      prop: 'amount',
      op: 'is_null',
      value: '',
    });
  });
});
