/**
 * The bars (or slices) a chart draws, memoised by the chart object they came from.
 *
 * A card re-renders for reasons that have nothing to do with its numbers (a row ticked, the rail opened, an outcome
 * arrived), and rebuilding forty datum objects with a click closure each time is work that produces the same picture.
 * The array is memoised on the chart object it came from, so the work happens when the numbers do.
 *
 * The selection is deliberately **not** part of a datum: ticking a row changes a colour, not a bar. Colours are looked
 * up from a set when the cells are rendered, so a selection change touches the cells and nothing else.
 */
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import { DEFAULT_BUCKETS, formatMeasure, intervalLabel, type ChartSettings } from './objectSetChartsModel';

export interface ChartDatum {
  key: string;
  label: string;
  range: string;
  count: number;
  baseline?: number;
  /** Intervals carry their edges, so a click can produce a range without a closure in the datum. */
  from?: number;
  to?: number;
}

const MEMOISED_BARS = new WeakMap<ObjectAggregateChart, Map<string, ChartDatum[]>>();
const MEMOISED_SLICES = new WeakMap<ObjectAggregateChart, ChartDatum[]>();

function barsOf(chart: ObjectAggregateChart, expanded: boolean): ChartDatum[] {
  if (chart.buckets) {
    return chart.buckets.map((bucket) => ({
      key: String(bucket.from),
      /* The axis shows where an interval starts; the full range belongs in the tooltip, where there is room for it. */
      label: formatMeasure(bucket.from),
      range: intervalLabel(bucket.from, bucket.to),
      count: bucket.count,
      from: bucket.from,
      to: bucket.to,
    }));
  }
  return (chart.values ?? []).slice(0, expanded ? 40 : 12).map((value) => ({
    key: value.value,
    label: value.value,
    range: value.value,
    count: value.measure ?? value.count,
    baseline: value.baseline_measure ?? value.baseline,
  }));
}

/** The same array for the same chart, however often the card re-renders. */
export function chartBars(chart: ObjectAggregateChart, expanded: boolean): ChartDatum[] {
  let byMode = MEMOISED_BARS.get(chart);
  if (!byMode) {
    byMode = new Map();
    MEMOISED_BARS.set(chart, byMode);
  }
  const mode = expanded ? 'all' : 'top';
  const hit = byMode.get(mode);
  if (hit) return hit;
  const built = barsOf(chart, expanded);
  byMode.set(mode, built);
  return built;
}

/** A pie draws the first eight values: a slice of the list, and its own array for the same reason. */
export function chartSlices(chart: ObjectAggregateChart): ChartDatum[] {
  const hit = MEMOISED_SLICES.get(chart);
  if (hit) return hit;
  const built = chartBars(chart, false).slice(0, 8);
  MEMOISED_SLICES.set(chart, built);
  return built;
}

/** Which bars are already conditions — a fact about the set, read when the cells are coloured. */
export function selectedBars(chart: ObjectAggregateChart, applied: Set<string>): Set<string> {
  const out = new Set<string>();
  if (chart.buckets) {
    for (const bucket of chart.buckets) {
      if (
        applied.has(`${chart.prop}\u0000ge\u0000${bucket.from}`) &&
        applied.has(`${chart.prop}\u0000lt\u0000${bucket.to}`)
      ) {
        out.add(String(bucket.from));
      }
    }
    return out;
  }
  for (const value of chart.values ?? []) {
    if (applied.has(`${chart.prop}\u0000${value.value}`)) out.add(value.value);
  }
  return out;
}

/**
 * How many intervals to ask for — none, when the chart measures instead of counting.
 *
 * A chart with a metric groups by the property and measures something else ("average fair rate by tier"). Asking for
 * buckets as well made the server answer with a histogram instead: the metric was ignored and a single-value card read 0.
 */
export function bucketsFor(settings: ChartSettings): number {
  if (settings.metric && settings.metric !== 'count') return 0;
  return settings.buckets ?? DEFAULT_BUCKETS;
}
