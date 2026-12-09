import { describe, expect, it } from 'vitest';
import { chartParams, formatColumns, parseCharts, parseColumns, rowsQueryKey, seedMissing } from './objectSetUrl';

describe('an exploration carries its charts in the address', () => {
  it('round-trips a chart with a metric, a split and a bucket count', () => {
    const specs = [
      { prop: 'region' },
      { prop: 'name', metric: 'avg' as const, measure: 'kpis.fill_rate' },
      { prop: 'channel_type', split: 'tier' },
      { prop: 'amount', buckets: 12 },
      { prop: 'tier', order: 'value-asc' as const, kind: 'pie' as const, span: 2 as const },
      { prop: 'region', order: 'count-asc' as const, valueQuery: 'silver' },
    ];
    expect(parseCharts(chartParams(specs))).toEqual(specs);
  });

  it('writes one parameter per chart and nothing else for a plain one', () => {
    /* Three plain charts read `?c=product_type&c=premium_range&c=…`, not `product_type~~~~~~~;…`. */
    expect(chartParams([{ prop: 'product_type' }, { prop: 'premium_range' }])).toEqual([
      'product_type',
      'premium_range',
    ]);
  });

  it('keeps a setting that follows an unset one', () => {
    /* The old fixed row had a dead slot where the sort belonged, so that setting never survived a round trip. */
    expect(chartParams([{ prop: 'tier', order: 'value-asc' }])).toEqual(['tier~~~~~va']);
    expect(parseCharts(['tier~~~~~va'])).toEqual([{ prop: 'tier', order: 'value-asc' }]);
    /* `v` is what a layout stored before the direction existed says: by the value, ascending. */
    expect(parseCharts(['tier~~~~~v'])).toEqual([{ prop: 'tier', order: 'value-asc' }]);
  });

  it('still reads an address written as one semicolon-joined row', () => {
    expect(parseCharts(['product_type~~~~~~~;premium_range~~~~~~~'])).toEqual([
      { prop: 'product_type' },
      { prop: 'premium_range' },
    ]);
  });

  it('treats no parameter as "no charts chosen", not as an empty list', () => {
    expect(parseCharts([])).toBeNull();
    expect(parseCharts([''])).toBeNull();
  });

  it('survives a property name that looks like a separator', () => {
    const specs = [{ prop: '@lineOfDistributor/tier', metric: 'linked' as const }];
    expect(parseCharts(chartParams(specs))).toEqual(specs);
  });
});

describe('columns', () => {
  it('round-trip in the chosen order', () => {
    expect(parseColumns(formatColumns(['b', 'a', 'c']))).toEqual(['b', 'a', 'c']);
  });

  it('tells "not chosen" from "chosen"', () => {
    expect(parseColumns(null)).toBeNull();
    expect(parseColumns('')).toEqual([]);
  });

  it('a layout that declares no columns does not hide them all', () => {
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
