import { describe, expect, it } from 'vitest';
import { savedExplorationSummary } from './explorationSubtitle';

const t = (key: string, options?: Record<string, unknown>) =>
  `${key}${options ? `:${Object.values(options).join(',')}` : ''}`;

const row = {
  filters: [{}, {}],
  layout: { charts: [{}, {}, {}], columns: ['a', 'b'] },
  updated_at: '2026-11-27T12:00:00Z',
};

describe('what a saved exploration holds', () => {
  it('counts the conditions and the layout it stores, and dates it', () => {
    /* Two explorations over one type are otherwise the same two lines of text. */
    const summary = savedExplorationSummary(row, t);

    expect(summary).toContain('objects.savedCharts:3');
    expect(summary).toContain('objects.savedColumns:2');
    expect(summary).toContain('objects.savedConditions:2');
    /* The day, not the second: this line sits in a card. */
    expect(summary).toContain('objects.savedUpdated:');
    expect(summary.match(/\d{1,2}:\d{2}/)).toBeNull();
  });

  it('says whose it is only when it is not mine', () => {
    expect(savedExplorationSummary({ ...row, mine: true, owner_name: '张三' }, t)).not.toContain(
      'objects.savedOwner'
    );
    expect(savedExplorationSummary({ ...row, mine: false, owner_name: '张三' }, t)).toContain(
      'objects.savedOwner:张三'
    );
  });

  it('does not invent a layout a bare exploration never had', () => {
    expect(savedExplorationSummary({ filters: [], layout: {}, updated_at: null }, t)).toBe(
      'objects.savedCharts:0 · objects.savedColumns:0 · objects.savedConditions:0'
    );
  });
});
