import { describe, expect, it } from 'vitest';
import {
  deltaLabel,
  diffCharts,
  isTimeline,
  formatMeasure,
  groupBySettings,
  intervalLabel,
  isHistogram,
  isIdentifierChart,
  showsValueList,
  cleanChartSpec,
  isComparableMetric,
  DEFAULT_BUCKETS,
  looksLikeAnIdentifier,
  chartObjects,
} from './objectSetChartsModel';

const chart = (values: [string, number][]) => ({
  prop: 'x',
  values: values.map(([value, count]) => ({ value, count })),
  truncated: false,
});

describe('an identifier is not a dimension', () => {
  it('drops a property that gives every object its own bar', () => {
    expect(isIdentifierChart(chart([['a', 1], ['b', 1], ['c', 1]]))).toBe(true);
  });

  it('keeps a property whose bars group the set', () => {
    expect(isIdentifierChart(chart([['华东', 36], ['华中', 33]]))).toBe(false);
    expect(isIdentifierChart(chart([['华东', 36], ['华中', 33]]))).toBe(false);
  });

  it('keeps a single-valued property: one bar still says "all of them"', () => {
    expect(isIdentifierChart(chart([['2026-W46', 7]]))).toBe(false);
    expect(isIdentifierChart(chart([]))).toBe(false);
  });

  it('keeps a measure chart: one object per value is the normal case for a KPI', () => {
    expect(
      isIdentifierChart({
        values: [
          { value: 'a', count: 1, measure: 0.579 },
          { value: 'b', count: 1, measure: 0.692 },
        ],
      })
    ).toBe(false);
  });

  it('keeps an identifier that happens to repeat once', () => {
    expect(isIdentifierChart(chart([['a', 1], ['b', 1], ['a', 2]]))).toBe(false);
  });

  it('identifies one chart at a time, and leaves the decision to the caller', () => {
    expect(isIdentifierChart(chart([['u1', 1], ['u2', 1]]))).toBe(true);
    expect(isIdentifierChart(chart([['华东', 36]]))).toBe(false);
  });
});

describe('a numeric property arrives as intervals', () => {
  const histogram = {
    prop: 'ic_ir',
    buckets: [
      { from: -1.03, to: -0.78, count: 4 },
      { from: -0.78, to: -0.53, count: 0 },
    ],
  };

  it('is a histogram, not a value distribution', () => {
    expect(isHistogram(histogram)).toBe(true);
  });

  it('is not mistaken for an identifier: its bars are intervals, not values', () => {
    expect(isIdentifierChart({ values: [] })).toBe(false);
  });

  it('labels a bar with its interval, without inventing precision', () => {
    expect(intervalLabel(-1.03, -0.78)).toBe('-1.03 – -0.78');
    expect(intervalLabel(0.5866666, 0.91)).toBe('0.587 – 0.91');
    expect(intervalLabel(3, 4)).toBe('3 – 4');
  });
});

describe('chart settings group the requests', () => {
  it('one request per distinct metric/split, props kept in order', () => {
    const groups = groupBySettings([
      { prop: 'region' },
      { prop: 'tier' },
      { prop: 'region', split: 'tier' },
      { prop: 'lead_time_weeks', metric: 'avg', measure: 'lead_time_weeks' },
    ]);
    expect(groups.map((group) => group.props)).toEqual([
      ['region', 'tier'],
      ['region'],
      ['lead_time_weeks'],
    ]);
    expect(groups[2].settings).toEqual({ metric: 'avg', measure: 'lead_time_weeks' });
  });

  it('a metric of count carries no measure', () => {
    expect(groupBySettings([{ prop: 'region', metric: 'count', measure: 'x' }])[0].settings).toEqual({});
  });
});

describe('measure labels stay readable', () => {
  it('abbreviates and trims', () => {
    expect(formatMeasure(12345)).toBe('1.2万');
    expect(formatMeasure(1234567)).toBe('1.2M');
    expect(formatMeasure(7)).toBe('7');
    expect(formatMeasure(2.3456)).toBe('2.35');
  });
});

describe('a difference reads as a share', () => {
  it('signs, rounds, and survives a zero baseline', () => {
    expect(deltaLabel(36, 180)).toBe('-80%');
    expect(deltaLabel(12, 10)).toBe('+20%');
    expect(deltaLabel(5, 0)).toBe('+∞');
    expect(deltaLabel(0, 0)).toBe('0');
  });
});

describe('an action is verified against the numbers it changed', () => {
  const chart = (prop: string, values: [string, number][]) => ({
    prop,
    values: values.map(([value, count]) => ({ value, count })),
  });

  it('lists only the values that moved, biggest move first', () => {
    const changes = diffCharts(
      [chart('region', [['华东', 36], ['华北', 33]])],
      [chart('region', [['华东', 30], ['华北', 33]])]
    );
    expect(changes).toEqual([
      { prop: 'region', moved: [{ value: '华东', before: 36, after: 30 }] },
    ]);
  });

  it('treats a value that appeared or disappeared as 0, not as missing', () => {
    const changes = diffCharts(
      [chart('tier', [['A', 2]])],
      [chart('tier', [['A', 2], ['B', 1]])]
    );
    expect(changes[0].moved).toEqual([{ value: 'B', before: 0, after: 1 }]);
  });

  it('reports nothing when a chart did not move at all', () => {
    expect(
      diffCharts([chart('tier', [['A', 2]])], [chart('tier', [['A', 2]])])
    ).toEqual([]);
  });

  it('compares measures when the chart measures something', () => {
    const before = [{ prop: 'x', values: [{ value: 'p', count: 2, measure: 10 }] }];
    const after = [{ prop: 'x', values: [{ value: 'p', count: 2, measure: 7 }] }];
    expect(diffCharts(before, after)[0].moved).toEqual([{ value: 'p', before: 10, after: 7 }]);
  });
});

describe('a period axis is a timeline', () => {
  it('is a timeline only when the server said so, and it is neither a histogram nor a cross-tab', () => {
    expect(isTimeline({ prop: 'cycle', order: 'chronological', values: [] })).toBe(true);
    expect(isTimeline({ prop: 'cycle', values: [] })).toBe(false);
    expect(
      isTimeline({ prop: 'cycle', order: 'chronological', buckets: [{ from: 0, to: 1, count: 1 }] })
    ).toBe(false);
  });
});

describe('an identifier chart, when the list was cut', () => {
  const page = (shown: number, count = 1) =>
    Array.from({ length: shown }, (_, i) => ({ value: `v${i}`, count }));

  it('does not claim "every object" from a page of the list', () => {
    /* InsuranceProduct: 20 of 82 names fetched. "Each of the 82 objects" needs the whole distribution; counting the
       distinct values globally is a second full scan whose aggregation state is O(distinct) anyway. */
    expect(isIdentifierChart({ values: page(20), truncated: true })).toBe(false);
  });

  it('says what it saw instead — and says it is not the whole list', () => {
    expect(looksLikeAnIdentifier({ values: page(20), truncated: true })).toBe(true);
    expect(looksLikeAnIdentifier({ values: page(20), truncated: false })).toBe(false);
    /* Values that group objects are not an identifier, cut or not. */
    expect(looksLikeAnIdentifier({ values: [{ value: 'a', count: 3 }], truncated: true })).toBe(false);
  });

  it('keeps the full sentence for a complete distribution, with its object count', () => {
    const complete = { values: [{ value: 'a', count: 1 }, { value: 'b', count: 1 }], truncated: false };
    expect(isIdentifierChart(complete)).toBe(true);
    expect(chartObjects(complete)).toBe(2);
  });
});

describe('what "Show all" can act on', () => {
  it('only a value list — an identifier card draws a sentence, so its toggle did nothing', () => {
    /* 20 values each holding one object, 82 objects behind them: the card says "an identifier", draws no list, and its
       "Show all 20" had nothing to expand. */
    expect(
      showsValueList({
        prop: 'name',
        values: Array.from({ length: 20 }, (_, i) => ({ value: `v${i}`, count: 1 })),
        truncated: true,
      })
    ).toBe(false);
  });

  it('is a value list when the values group objects', () => {
    expect(
      showsValueList({ prop: 'region', values: [{ value: '华东', count: 36 }, { value: '华中', count: 33 }] })
    ).toBe(true);
  });

  it('is not a list for a histogram or a cross-tab', () => {
    expect(showsValueList({ prop: 'qty', buckets: [{ from: 0, to: 10, count: 3 }] })).toBe(false);
    expect(showsValueList({ prop: 'region', cells: [{ value: '华东', split: 'B', count: 3 }] })).toBe(false);
  });
});

describe('what a setting change stores', () => {
  it('keeps every setting the model understands', () => {
    /* Choosing Bars → Pie used to be stored and then thrown away: the cleanup kept `{prop, metric, measure, split}`,
       so the chart came back as bars. */
    expect(
      cleanChartSpec('region', {
        metric: 'avg',
        measure: 'lead_time_weeks',
        split: 'tier',
        buckets: 12,
        order: 'value-asc',
        valueQuery: 'silver',
        kind: 'pie',
        span: 2,
      })
    ).toEqual({
      prop: 'region',
      metric: 'avg',
      measure: 'lead_time_weeks',
      split: 'tier',
      buckets: 12,
      order: 'value-asc',
      valueQuery: 'silver',
      kind: 'pie',
      span: 2,
    });
  });

  it('drops the values that mean "not chosen"', () => {
    expect(cleanChartSpec('region', { metric: 'count', kind: 'bars', span: 1 })).toEqual({
      prop: 'region',
    });
    /* A measure without a metric that uses it says nothing. */
    expect(cleanChartSpec('region', { measure: 'x' })).toEqual({ prop: 'region' });
    /* The default interval count is "not stated", which is what `chartKey` assumes too. */
    expect(cleanChartSpec('qty', { buckets: DEFAULT_BUCKETS })).toEqual({ prop: 'qty' });
  });
});

describe('what a second set can be compared with', () => {
  it('allows only the metrics that combine across two sets', () => {
    for (const metric of ['count', 'sum', 'avg', undefined] as const) {
      expect(isComparableMetric(metric)).toBe(true);
    }
    /* A percentile, an extreme, and two counts of things that exist in one set only. */
    for (const metric of ['p50', 'p90', 'min', 'max', 'unique', 'linked'] as const) {
      expect(isComparableMetric(metric)).toBe(false);
    }
  });
});
