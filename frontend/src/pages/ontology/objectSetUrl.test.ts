import { describe, expect, it } from 'vitest';
import { formatCharts, formatTables, parseCharts, parseTables, rowsQueryKey, seedMissing } from './objectSetUrl';

describe('an exploration carries its charts in the address', () => {
  it('round-trips a chart with a metric, a split and a bucket count', () => {
    const specs = [
      { prop: 'region' },
      { prop: 'name', metric: 'avg' as const, measure: 'kpis.fill_rate' },
      { prop: 'channel_type', split: 'tier' },
      { prop: 'amount', buckets: 12 },
    ];
    expect(parseCharts(formatCharts(specs))).toEqual(specs);
  });

  it('treats an absent parameter as "no charts chosen", not as an empty list', () => {
    expect(parseCharts(null)).toBeNull();
    expect(parseCharts('')).toBeNull();
  });

  it('survives a property name that looks like a separator', () => {
    const specs = [{ prop: '@lineOfDistributor/tier', metric: 'linked' as const }];
    expect(parseCharts(formatCharts(specs))).toEqual(specs);
  });
});

describe('tables', () => {
  it('round-trip columns and table order', () => {
    const tables = [
      ['b', 'a', 'c'],
      ['a'],
    ];
    expect(parseTables(formatTables(tables))).toEqual(tables);
  });

  it('reads a single-table address written before tables were a list', () => {
    expect(parseTables('b,a,c')).toEqual([['b', 'a', 'c']]);
  });

  it('keeps a table whose columns were all unticked', () => {
    expect(parseTables('a,b;')).toEqual([['a', 'b'], []]);
  });

  it('tells "not chosen" from "chosen"', () => {
    expect(parseTables(null)).toBeNull();
    expect(parseTables('')).toEqual([[]]);
  });

  it('a layout that declares no table does not hide them all', () => {
    /* Absent `cols` means "every property"; an empty one means "none". Seeding the empty choice here would open a
       saved exploration with a table of nothing. */
    const params = new URLSearchParams();
    seedMissing(params, [], []);
    expect(params.get('cols')).toBeNull();
  });
});

describe('rowsQueryKey', () => {
  it('does not change when only charts or columns do', () => {
    const base = new URLSearchParams('f=cycle:eq:2026-W46&sort=-forecast_qty&cols=a,b');
    const edited = new URLSearchParams('f=cycle:eq:2026-W46&sort=-forecast_qty&cols=a&c=x~count');
    expect(rowsQueryKey(edited)).toBe(rowsQueryKey(base));
  });

  it('changes when a condition does', () => {
    const a = new URLSearchParams('f=cycle:eq:2026-W46');
    const b = new URLSearchParams('f=cycle:eq:2026-W47');
    expect(rowsQueryKey(b)).not.toBe(rowsQueryKey(a));
  });
});
