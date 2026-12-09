import { describe, expect, it } from 'vitest';
import {
  clampWidth,
  columnWidth,
  DEFAULT_COLUMN_WIDTH,
  layoutColumnLayout,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  moveColumn,
} from './columnLayout';

describe('column widths', () => {
  it('falls back to the default when nothing was dragged', () => {
    expect(columnWidth({}, 'region')).toBe(DEFAULT_COLUMN_WIDTH);
    expect(columnWidth({ region: 260 }, 'region')).toBe(260);
    /* A stored width below the reachable minimum is not a width. */
    expect(columnWidth({ region: 4 }, 'region')).toBe(DEFAULT_COLUMN_WIDTH);
  });

  it('clamps a drag to what a column can be', () => {
    expect(clampWidth(10)).toBe(MIN_COLUMN_WIDTH);
    expect(clampWidth(5000)).toBe(MAX_COLUMN_WIDTH);
    expect(clampWidth(241.7)).toBe(242);
  });

  it('reads widths and the pinned count from a saved layout', () => {
    expect(layoutColumnLayout({ widths: { region: 240, tier: 10 }, frozen: 2, wrap: true })).toEqual({
      widths: { region: 240 },
      frozen: 2,
      wrap: true,
    });
    expect(layoutColumnLayout(undefined)).toEqual({ widths: {}, frozen: 0, wrap: false });
  });
});

describe('moving a column', () => {
  it('splices rather than swaps', () => {
    expect(moveColumn(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveColumn(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('leaves the order alone for a drop on itself or outside the list', () => {
    const columns = ['a', 'b'];
    expect(moveColumn(columns, 1, 1)).toBe(columns);
    expect(moveColumn(columns, 0, 9)).toBe(columns);
  });
});
