import { describe, expect, it } from 'vitest';
import { chartSummary } from './objectSetTable';

const rows = [
  { count: 3, measure: 10 },
  { count: 7, measure: 20 },
];

describe('the summary row of a statistics table', () => {
  it('adds a sum and re-weights a mean by its group size', () => {
    /* 10 and 20 are group sums: the set's sum is 30. A mean of 10 over 3 and 20 over 7 is 17, not 15 — averaging the
       two averages would weight a group of three the same as a group of seven. */
    expect(chartSummary(rows, 'sum')).toEqual({ objects: 10, measure: 30 });
    expect(chartSummary(rows, 'avg').measure).toBeCloseTo(17);
  });

  it('takes the smallest and largest group value', () => {
    expect(chartSummary(rows, 'min').measure).toBe(10);
    expect(chartSummary(rows, 'max').measure).toBe(20);
  });

  it('says nothing for a percentile: it cannot be combined from its groups', () => {
    expect(chartSummary(rows, 'p90')).toEqual({ objects: 10, measure: null });
  });

  it('counts objects when the chart is a count', () => {
    expect(chartSummary(rows, 'count')).toEqual({ objects: 10, measure: null });
  });
});
