import { describe, expect, it } from 'vitest';
import type { ExplorationResponse } from '../../data/explorationsApi';
import { hasUnsavedLayout, type ExplorationLayoutOnScreen } from './unsavedLayout';

const saved = (layout: Record<string, unknown>): ExplorationResponse =>
  ({ id: 'e1', layout } as unknown as ExplorationResponse);

const onScreen = (over: Partial<ExplorationLayoutOnScreen> = {}): ExplorationLayoutOnScreen => ({
  charts: [{ prop: 'region' }],
  columns: ['a', 'b'],
  sorts: [],
  widths: {},
  frozen: 0,
  wrap: false,
  ...over,
});

describe('unsaved layout', () => {
  it('is clean when the screen matches the stored layout', () => {
    const row = saved({ charts: [{ prop: 'region' }], columns: ['a', 'b'], sorts: [] });
    expect(hasUnsavedLayout(row, onScreen())).toBe(false);
  });

  it('is dirty when a column was hidden or moved', () => {
    const row = saved({ charts: [{ prop: 'region' }], columns: ['a', 'b'], sorts: [] });
    expect(hasUnsavedLayout(row, onScreen({ columns: ['a'] }))).toBe(true);
    expect(hasUnsavedLayout(row, onScreen({ columns: ['b', 'a'] }))).toBe(true);
  });

  it('is not dirtied by which view is open', () => {
    /* Switching to Results to read rows is navigation; the layout's `perspective` is about a later visit. */
    const row = saved({ charts: [{ prop: 'region' }], columns: ['a', 'b'], sorts: [], perspective: 'explore' });
    expect(hasUnsavedLayout(row, onScreen())).toBe(false);
  });

  it('reads a layout stored with the older table shape', () => {
    const row = saved({ charts: [{ prop: 'region' }], tables: [['a', 'b']] });
    expect(hasUnsavedLayout(row, onScreen())).toBe(false);
  });

  it('has nothing to be dirty about when the exploration is not saved', () => {
    expect(hasUnsavedLayout(null, onScreen())).toBe(false);
  });
});

describe('a comparison is part of the view', () => {
  const base = {
    charts: [],
    columns: [],
    sorts: [],
    widths: {},
    frozen: 0,
    wrap: false,
  };

  it('says there is something to save when the baseline changed', () => {
    /* Saving a comparison view and reopening it without its baseline is a different view. */
    const saved = { layout: { ...base, compare: 'row-1' } } as never;

    expect(hasUnsavedLayout(saved, { ...base, compare: 'row-1' })).toBe(false);
    expect(hasUnsavedLayout(saved, { ...base, compare: 'all' })).toBe(true);
    expect(hasUnsavedLayout(saved, { ...base })).toBe(true);
  });
});
