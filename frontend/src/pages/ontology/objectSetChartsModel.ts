import type { ChartOrder, ObjectAggregateChart } from '../../data/ontologyApi';
import type { Perspective } from './objectSetUrl';

/**
 * Which aggregate results are worth drawing.
 *
 * A property that gives every object its own bar is an identifier — a uuid, a name, a hash. Drawing it produces
 * twelve bars of height one, which reads as "no data" even though the query answered. The set's default charts are
 * its first declared properties, so for an object type whose key comes first this is the *normal* case, not an edge
 * one.
 *
 * The test is the data, not the name: `count === 1` for every value and more than one value means nothing groups.
 */
export function isIdentifierChart(
  chart: Pick<ObjectAggregateChart, 'values' | 'truncated'>
): boolean {
  const values = chart.values ?? [];
  /* A measure changes what a bar means: eight scenarios each holding one object is still eight values worth
     reading, because the bar is the measure, not the count. Only a count chart can be all-identifiers. */
  if (values.some((value) => value.measure !== undefined)) return false;
  if (values.length <= 1 || !values.every((value) => value.count === 1)) return false;
  /* "Every object has its own value" is a statement about the **whole** set, so it needs a complete distribution. A
     chart cut at twenty values cannot say it: counting the distinct values globally is a second full scan (and its
     aggregation state is O(distinct) anyway), which is why the cut list gets the hedged sentence instead. */
  return !chart.truncated;
}

/** The objects behind a complete distribution — the number the identifier sentence is about. */
export function chartObjects(chart: Pick<ObjectAggregateChart, 'values'>): number {
  return (chart.values ?? []).reduce((sum, value) => sum + value.count, 0);
}

/**
 * Whether this card draws a **list of values** — the only shape "Show all" and the truncation note apply to.
 *
 * An identifier card draws a sentence instead of bars, so its "Show all 20" toggled state that nothing consumed: the
 * button did nothing. A histogram's axis is intervals and a cross-tab's is a matrix; neither is a list either.
 */
export function showsValueList(chart: ObjectAggregateChart): boolean {
  if (chart.cells || isHistogram(chart)) return false;
  if (isIdentifierChart(chart)) return false;
  return !looksLikeAnIdentifier(chart);
}

/**
 * A cut list whose every shown value holds exactly one object: the page cannot claim "every object" (it has twenty of
 * them), but it can say what it saw. Drawing twenty bars of height one would read as "no data" instead.
 */
export function looksLikeAnIdentifier(
  chart: Pick<ObjectAggregateChart, 'values' | 'truncated'>
): boolean {
  const values = chart.values ?? [];
  if (!chart.truncated || values.length <= 1) return false;
  if (values.some((value) => value.measure !== undefined)) return false;
  return values.every((value) => value.count === 1);
}

/** A chart of a period property: the values are in time order, so it is read as a trend. */
export function isTimeline(chart: ObjectAggregateChart): boolean {
  return chart.order === 'chronological' && !isHistogram(chart) && !chart.cells;
}

/** A histogram is drawn as it arrives; only value distributions can be identifiers. */
export function isHistogram(chart: ObjectAggregateChart): boolean {
  return (chart.buckets?.length ?? 0) > 0;
}

/** `12.5 – 13` — the interval a bar stands for, without inventing precision it does not have. */
export function intervalLabel(from: number, to: number): string {
  const trim = (value: number) => String(Number(value.toFixed(3)));
  return `${trim(from)} – ${trim(to)}`;
}

/** Which property+value pairs are already conditions, so a chosen bar can be drawn as selected. */
export function appliedKeys(filters: string[]): Set<string> {
  const out = new Set<string>();
  for (const filter of filters) {
    const [prop, op, rawValue] = filter.split(':');
    if (!prop || !rawValue) continue;
    if (op === 'eq') out.add(`${prop}\u0000${rawValue}`);
    if (op === 'ge' || op === 'lt') out.add(`${prop}\u0000${op}\u0000${rawValue}`);
  }
  return out;
}

/** What a chart measures and what it splits by, besides the property it groups on. */
export interface ChartSettings {
  metric?: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'p50' | 'p90' | 'linked' | 'unique';
  measure?: string;
  split?: string;
  /** Intervals for a numeric property; 8 when not chosen. A text property ignores it. */
  buckets?: number;
  /** A listogram's own sort: by how many objects hold a value, or by the value itself, each way round. */
  order?: ChartOrder;
  /** A keyword on the values of this chart's own property — "the tiers containing silver". */
  valueQuery?: string;
  /** How the numbers are drawn. `stat` is one number for the whole set, not a distribution. */
  kind?: 'bars' | 'pie' | 'stat' | 'table';
  /** One or two columns wide, of the two the grid has. */
  span?: 1 | 2;
}

export interface ChartSpec extends ChartSettings {
  prop: string;
}

/**
 * Which metrics a second set can be compared with.
 *
 * Comparing sends the same chart twice, one branch per set, and puts the two numbers side by side: counts add, sums add,
 * a mean is re-combined from sum and count. A percentile or an extreme of two sets cannot be combined this way, and
 * `unique`/`linked` count things that only exist inside one set. Asking anyway is a 400, so the offer is narrowed
 * rather than the request failing later.
 */
export const COMPARABLE_METRICS = ['count', 'sum', 'avg'] as const;

export function isComparableMetric(metric: ChartSettings['metric'] | undefined): boolean {
  return COMPARABLE_METRICS.includes((metric ?? 'count') as (typeof COMPARABLE_METRICS)[number]);
}

/**
 * A chart's identity is what it asks, not which property it asks about.
 *
 * "Fill rate per plan" and "waste per plan" are two charts over the same property; keying them by the property
 * would make the second one overwrite the first one's settings. The signature is also what a save stores, so two
 * charts of one property survive a round trip.
 */
export function chartKey(spec: ChartSpec): string {
  const metric = spec.metric && spec.metric !== 'count' ? spec.metric : 'count';
  /* The default interval count is "not stated": `buckets: 8` and no buckets are the same chart, and the request
     grouping relies on that — a key that disagrees with the group's settings drops the chart from the grid. */
  const buckets = spec.buckets && spec.buckets !== DEFAULT_BUCKETS ? String(spec.buckets) : '';
  return [
    spec.prop,
    metric,
    spec.measure ?? '',
    spec.split ?? '',
    buckets,
    spec.order && spec.order !== 'count-desc' ? ORDER_TOKENS[spec.order] : '',
    spec.kind ?? '',
    spec.span ? String(spec.span) : '',
  ].join('\u0000');
}

/**
 * The spec to store after a setting changed: **every** setting is kept, and only the ones that say nothing are dropped.
 *
 * `kind`, `buckets`, `valueOrder` and `span` were added to the model after this cleanup was written by hand, which kept
 * the spec down to `{prop, metric, measure, split}` — choosing Bars → Pie was stored and then discarded, so the chart
 * came back as bars. Defaults are dropped by name so a saved chart stays one line shorter, not so the list of settings
 * has to be maintained twice.
 */
export function cleanChartSpec(prop: string, settings: ChartSettings): ChartSpec {
  const spec: ChartSpec = { prop };
  if (settings.metric && settings.metric !== 'count') spec.metric = settings.metric;
  if (spec.metric && settings.measure) spec.measure = settings.measure;
  if (settings.split) spec.split = settings.split;
  if (settings.buckets && settings.buckets !== DEFAULT_BUCKETS) spec.buckets = settings.buckets;
  if (settings.order && settings.order !== 'count-desc') spec.order = settings.order;
  if (settings.valueQuery?.trim()) spec.valueQuery = settings.valueQuery.trim();
  if (settings.kind && settings.kind !== 'bars') spec.kind = settings.kind;
  if (settings.span === 2) spec.span = 2;
  return spec;
}

export function addSpec(specs: ChartSpec[], spec: ChartSpec): ChartSpec[] {
  return specs.some((existing) => chartKey(existing) === chartKey(spec))
    ? specs
    : [...specs, spec];
}

/**
 * Charts are requested in groups, because the aggregation takes one metric/split per call: two charts with different
 * settings are two round trips, and charts that share settings travel together.
 */
export function groupBySettings(specs: ChartSpec[]): { settings: ChartSettings; props: string[] }[] {
  const groups = new Map<string, { settings: ChartSettings; props: string[] }>();
  for (const spec of specs) {
    const settings: ChartSettings = {};
    if (spec.metric && spec.metric !== 'count') settings.metric = spec.metric;
    if (settings.metric) settings.measure = spec.measure;
    if (spec.split) settings.split = spec.split;
    /* The interval count is part of the request, so two charts that disagree about it are two calls. */
    if (spec.buckets && spec.buckets !== DEFAULT_BUCKETS) settings.buckets = spec.buckets;
    if (spec.order && spec.order !== 'count-desc') settings.order = spec.order;
    if (spec.valueQuery?.trim()) settings.valueQuery = spec.valueQuery.trim();
    if (spec.kind && spec.kind !== 'bars') settings.kind = spec.kind;
    if (spec.span === 2) settings.span = 2;
    const key = JSON.stringify(settings);
    const group = groups.get(key) ?? { settings, props: [] };
    group.props.push(spec.prop);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * A chart's sort, as one short token in the address.
 *
 * The default is not written, so a plain chart stays just its property. `v` is what a stored layout from before the
 * choice of direction says, and it means what it said then: by the value, ascending.
 */
export const ORDER_TOKENS: Record<ChartOrder, string> = {
  'count-desc': 'cd',
  'count-asc': 'ca',
  'value-asc': 'va',
  'value-desc': 'vd',
};

export const TOKEN_ORDERS: Record<string, ChartOrder> = {
  ...Object.fromEntries(Object.entries(ORDER_TOKENS).map(([order, token]) => [token, order])),
  v: 'value-asc',
};

/** How many intervals a numeric property is split into unless the caller says otherwise. */
export const DEFAULT_BUCKETS = 8;

/** `1.4 万` style labels, so an average of 12,345 is readable in a 12px chart. */
export function formatMeasure(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (abs >= 10_000) return `${Number((value / 10_000).toFixed(1))}万`;
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

/** `[{prop, metric?, measure?, split?}, …]` → `{prop: {metric?, measure?, split?}}`, dropping what says nothing. */
export function settingsOf(charts: ChartSpec[]): Record<string, ChartSettings> {
  const out: Record<string, ChartSettings> = {};
  for (const chart of charts) {
    const settings: ChartSettings = {};
    if (chart.metric && chart.metric !== 'count') settings.metric = chart.metric;
    if (settings.metric && chart.measure) settings.measure = chart.measure;
    if (chart.split) settings.split = chart.split;
    if (Object.keys(settings).length > 0) out[chart.prop] = settings;
  }
  return out;
}

/** `+12%` / `-3%` — a difference is easier to read as a share when the two numbers are far apart. */
export function deltaLabel(current: number, baseline: number): string {
  if (!baseline) return current ? '+∞' : '0';
  const pct = ((current - baseline) / baseline) * 100;
  const rounded = Math.round(pct);
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

export interface ChartChange {
  prop: string;
  /** Only the values that moved — a chart where nothing moved is not a change. */
  moved: { value: string; before: number; after: number }[];
}

/** The number a bar stands for: the measure when the chart measures something, its object count otherwise. */
function barValue(row: { count: number; measure?: number }): number {
  return row.measure ?? row.count;
}

/**
 * What an action did, per chart, by comparing the numbers before it ran with the numbers after.
 *
 * This is the fourth step of the loop — analyse, choose, act, **verify**. Without it an action is a message that was
 * sent; with it, the same screen answers "did it change anything, and where". A chart that moved nowhere is reported
 * as nothing rather than as an empty section, because "no change" is the answer to the question that was asked.
 */
export function diffCharts(
  before: ObjectAggregateChart[],
  after: ObjectAggregateChart[]
): ChartChange[] {
  const beforeByProp = new Map(before.map((chart) => [chart.prop, chart]));
  const changes: ChartChange[] = [];
  for (const chart of after) {
    const previous = beforeByProp.get(chart.prop);
    if (!previous) continue;
    const beforeValues = new Map((previous.values ?? []).map((row) => [row.value, barValue(row)]));
    const afterValues = new Map((chart.values ?? []).map((row) => [row.value, barValue(row)]));
    const values = new Set([...beforeValues.keys(), ...afterValues.keys()]);
    const moved: ChartChange['moved'] = [];
    for (const value of values) {
      const was = beforeValues.get(value) ?? 0;
      const now = afterValues.get(value) ?? 0;
      if (Math.abs(now - was) > 1e-9) moved.push({ value, before: was, after: now });
    }
    if (moved.length > 0) {
      moved.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before));
      changes.push({ prop: chart.prop, moved });
    }
  }
  return changes;
}

/**
 * One number for the whole set, from the distribution that is already loaded.
 *
 * Every object sits in exactly one bar of a one-dimensional chart, so the total of a count chart is the size of the
 * set and the total of a measure chart is the sum of that measure — no second query, and no chance of the number
 * disagreeing with the bars beside it.
 */
export function setTotal(chart: ObjectAggregateChart, metric: ChartSettings['metric']): number {
  /* `unique` is not derived from the values: the server counted the distinct values the property has. */
  if (metric === 'unique') return chart.unique ?? 0;
  const values = chart.values ?? [];
  if (!values.length) return 0;
  if (metric === 'avg') {
    /* Weighted by how many objects each group holds: an unweighted mean of group means lets a group of two count as
       much as a group of two thousand. */
    const measured = values.filter((value) => value.measure !== undefined);
    const objects = measured.reduce((sum, value) => sum + value.count, 0);
    if (objects === 0) return 0;
    return measured.reduce((sum, value) => sum + (value.measure ?? 0) * value.count, 0) / objects;
  }
  if (metric === 'min') return Math.min(...values.map((value) => value.measure ?? value.count));
  if (metric === 'max') return Math.max(...values.map((value) => value.measure ?? value.count));
  return values.reduce((sum, value) => sum + (value.measure ?? value.count), 0);
}

/** The charts and columns a stored layout carries, in the shape the page seeds from. */
export function layoutChoiceParts(choice: { layout?: Record<string, unknown> }): {
  charts: ChartSpec[] | null;
  columns: string[];
  perspective: Perspective | null;
} {
  const charts = (choice.layout?.charts as ChartSpec[] | undefined) ?? [];
  return {
    charts: charts.length > 0 ? charts : null,
    columns: layoutColumns(choice.layout),
    perspective: layoutPerspective(choice.layout),
  };
}

/** The view a layout opens on, when it names a renderable one. */
export function layoutPerspective(layout: Record<string, unknown> | undefined): Perspective | null {
  const perspective = layout?.perspective;
  return perspective === 'explore' || perspective === 'results' ? perspective : null;
}

/**
 * The columns a saved layout declares. `tables` is the shape a layout stored while the Results view was briefly a
 * list of tables; its first table is the one that survived, so an old row still opens with its columns.
 */
export function layoutColumns(layout: Record<string, unknown> | undefined): string[] {
  const columns = layout?.columns;
  if (Array.isArray(columns)) return columns.map((name) => String(name));
  const tables = layout?.tables;
  if (Array.isArray(tables) && Array.isArray(tables[0])) {
    return (tables[0] as unknown[]).map((name) => String(name));
  }
  return [];
}
