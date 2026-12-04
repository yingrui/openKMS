import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchObjectAggregate, type ObjectAggregateChart } from '../../data/ontologyApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { Loading } from '../../styles/design-system/Loading';
import { ObjectSetChartNoDimension } from './ObjectSetChartNoDimension';
import { ObjectSetChartMeta } from './ObjectSetChartMeta';
import { ObjectSetChartTable } from './ObjectSetChartTable';
import { ObjectSetChartSettingsForm } from './ObjectSetChartSettings';
import {
  chartKey,
  deltaLabel,
  formatMeasure,
  DEFAULT_BUCKETS,
  groupBySettings,
  intervalLabel,
  setTotal,
  isHistogram,
  isIdentifierChart,
  showsValueList,
  appliedKeys,
  looksLikeAnIdentifier,
  isTimeline,
  type ChartSettings,
  type ChartSpec,
} from './objectSetChartsModel';

/**
 * The exploration's chart area: one chart per property, each aggregating **the current object set**. Clicking a bar
 * adds that value as a condition, which is what makes a chart a control rather than a report; and a chart can measure
 * something (`avg fill_rate` per region) or split by a second property (`region × tier`), which counts could not.
 */
export function ObjectSetCharts({
  typeId,
  search,
  filters,
  specs,
  typeReady,
  options,
  labels,
  compare,
  onSettings,
  onPick,
  onPickPair,
  onPickRange,
  onRemove,
  onMove,
  canMove,
  onLoaded,
  refreshKey,
}: {
  typeId: string;
  search: string;
  filters: string[];
  /** The charts to draw, in order. Each one carries its own metric/measure/split. */
  specs: ChartSpec[];
  typeReady: boolean;
  /** Properties a chart may measure or split by — the type's own and its neighbours'. */
  options: { value: string; label: string }[];
  /** `@link/prop` → what a reader calls it ("经销商 · tier"), so a title is not a query fragment. */
  labels?: Record<string, string>;
  /** A second set to aggregate every chart over, when the caller asked for a comparison. */
  compare?: { filters: string[]; search?: string; label: string };
  onSettings?: (key: string, next: ChartSettings) => void;
  onPick: (prop: string, value: string, extend?: boolean) => void;
  /** A cross-tab cell is two conditions, not one: the row *and* the column. */
  onPickPair?: (prop: string, value: string, splitProp: string, splitValue: string) => void;
  /** A histogram bar is an interval, so picking one adds two conditions rather than one. */
  onPickRange?: (prop: string, from: number, to: number) => void;
  /** Chart editing: removing a chart is not removing its condition (the docs are explicit). */
  onRemove?: (key: string) => void;
  /** Move a chart one step, or drop it onto another chart's position. */
  onMove?: (key: string, target: -1 | 1 | string) => void;
  canMove?: boolean;
  /** The numbers on screen, so the caller can compare them with the numbers after an action. */
  onLoaded?: (charts: ObjectAggregateChart[]) => void;
  /** Bump to re-read: an action has changed the objects this set contains. */
  refreshKey?: number;
}) {
  const { t } = useTranslation('explore');
  /* The callback is read from a ref: passing it as a dependency would re-run the load on every parent render, and the
     load sets state, so that is a loop rather than a refresh. */
  const loadedRef = useRef(onLoaded);
  loadedRef.current = onLoaded;
  /* `refreshKey` only means "read again": it is not part of the request, so it is read through a ref and used as a
     cache-buster instead of a dependency of the request itself. */
  const refresh = useRef(refreshKey ?? 0);
  /* Each drawn chart carries its spec: two charts may read one property with different settings. */
  const [rows, setRows] = useState<DrawnChart[]>([]);
  const lastDrawn = useRef<typeof rows>([]); // a reload must not blank the grid while it is in flight
  /* Which charts show all their values rather than the first dozen. */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  /* A card's settings open in the card: a 208px popover for five fields was cramped and clipped. */
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  /* A typed interval per histogram: the documented alternative to dragging across buckets. */
  const [ranges, setRanges] = useState<Record<string, { from: string; to: string }>>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);

  /* Settings are part of the request, so charts that share them travel in one call and keep their order. */
  /* A metric without its measure is a half-written chart: asking for it would answer "needs a measure" before the
     reader has had the chance to pick one. */
  const ready = useMemo(
    () => specs.filter((spec) => !spec.metric || spec.metric === 'count' || spec.metric === 'linked' || spec.measure),
    [specs]
  );
  const groups = useMemo(() => groupBySettings(ready), [ready]);

  const load = useCallback(async () => {
    if (!typeId || groups.length === 0) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setFailed(null);
    try {
      const responses = await Promise.all(
        groups.map((group) =>
          fetchObjectAggregate(typeId, {
            props: group.props,
            search: search.trim() || undefined,
            filters,
            buckets: group.settings.buckets ?? DEFAULT_BUCKETS,
            limit: 20,
            ...group.settings,
            /* The keyword asks the same question of both sets, so it reaches both (the table already did). Conditions
               do not: they are how a set is defined, and two compared sets exist *because* those differ. */
            compare: compare ? { filters: compare.filters, search: search.trim() || undefined } : undefined,
          })
        )
      );
      /* Two charts may ask about the same property with different settings, so the results are matched by the
         chart's identity — property plus what it measures — not by the property alone. */
      const byKey = new Map<string, ObjectAggregateChart>();
      groups.forEach((group, index) => {
        const response = responses[index];
        for (const spec of specs.filter((chart) =>
          group.props.includes(chart.prop) &&
          chartKey({ prop: chart.prop, ...group.settings }) === chartKey(chart)
        )) {
          const hit = response.charts.find((chart) => chart.prop === spec.prop);
          if (hit) byKey.set(chartKey(spec), hit);
        }
      });
      /* Identifiers are kept, not dropped: the reader added that chart and needs to know why it shows nothing —
         twelve bars of height one look like a failure, but a chart that silently disappears looks like a bug. */
      const drawn = ready
        .map((spec) => ({ spec, slot: specs.indexOf(spec), chart: byKey.get(chartKey(spec)) }))
        .filter((row): row is DrawnChart => Boolean(row.chart));
      lastDrawn.current = drawn;
      setRows(drawn);
      loadedRef.current?.(drawn.map((row) => row.chart));
    } catch (error) {
      /* The previous charts stay: a failed reload is no reason to throw away a picture that was right a moment ago.
         The message names what actually happened: "graph unavailable" was the answer for a refused request too,
         which sent the reader looking at the wrong component. */
      setFailed(error instanceof Error ? error.message : '');
    } finally {
      setLoading(false);
    }
  }, [typeId, search, filters, groups, compare, ready]);

  useEffect(() => {
    if ((refreshKey ?? 0) === refresh.current) return;
    refresh.current = refreshKey ?? 0;
    void load();
  }, [refreshKey, load]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Which property+value pairs are already conditions, so a chosen bar can be highlighted. */
  const applied = useMemo(() => appliedKeys(filters), [filters]);

  const shown = rows.length > 0 ? rows : lastDrawn.current;
  if ((shown.length === 0 && loading) || (specs.length === 0 && !typeReady)) {
    return <Loading label={t('objectSet.chartsLoading')} />;
  }
  if (shown.length === 0) {
    return failed !== null
      ? <EmptyState title={t('objectSet.chartsFailed')} description={failed || undefined} />
      : <EmptyState title={t('objectSet.chartsEmpty')} />;
  }

  return (
    <div className="object-set-charts">
      {shown.map(({ spec, slot, chart }) => {
        /* The panel's open state is keyed by the card, not by the settings: keyed by the settings, every change
           closed the panel it was made in. */
        const chartSettings: ChartSettings = spec;
        const key = chartKey(spec);
        const title = labels?.[chart.prop] ?? chart.prop;
        const metricName = chartSettings.metric
          ? t(`objectSet.metric_${chartSettings.metric}`)
          : null;
        const measureName = chartSettings.measure
          ? (labels?.[chartSettings.measure] ?? chartSettings.measure)
          : '';
        const measureLabel =
          chartSettings.metric === 'linked'
            ? t('objectSet.metricLinked')
            : metricName && chartSettings.metric !== 'count'
              ? `${metricName} ${measureName}`.trim()
              : null;
        /* "Show all" and the truncation note only mean something when the card draws a list of values. */
        const list = showsValueList(chart);
        /* One bar list for every shape: a value bar narrows to one value, an interval bar to a range. */
        const data = isHistogram(chart)
          ? (chart.buckets ?? []).map((bucket) => {
              const selected =
                applied.has(`${chart.prop}\u0000ge\u0000${bucket.from}`) &&
                applied.has(`${chart.prop}\u0000lt\u0000${bucket.to}`);
              return {
                key: String(bucket.from),
                /* The axis shows where an interval starts; the full range belongs in the tooltip, where there is
                   room for it. Eight rotated ranges overlap into noise at this width. */
                label: formatMeasure(bucket.from),
                range: intervalLabel(bucket.from, bucket.to),
                count: bucket.count,
                selected,
                pick: () => onPickRange?.(chart.prop, bucket.from, bucket.to),
              };
            })
          : (chart.values ?? [])
              .slice(0, expanded[chartKey(spec)] ? 40 : 12)
              .map((value) => ({
              key: value.value,
              label: value.value,
              range: value.value,
              count: value.measure ?? value.count,
              baseline: value.baseline_measure ?? value.baseline,
              selected: applied.has(`${chart.prop}\u0000${value.value}`),
              pick: (extend?: boolean) => onPick(chart.prop, value.value, extend),
            }));
        return (
          <figure
            key={key}
            className={`object-set-chart${chartSettings.span === 2 ? ' object-set-chart--wide' : ''}`}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
            }}
            onDrop={(event) => {
              event.preventDefault();
              const from = event.dataTransfer.getData('text/plain');
              if (from && from !== key) onMove?.(from, key);
            }}
          >
            {/* Dragging starts from the title, not the card: a draggable card turns a slightly-moved click on the ×
                into a drag, and the button then never fires. */}
            <figcaption
              className="object-set-chart__title"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData('text/plain', key);
                event.dataTransfer.effectAllowed = 'move';
              }}
            >
              <span className="object-set-chart__name">
                {title}
                {list && (chart.values ?? []).length > 12 ? (
                  <button
                    type="button"
                    className="btn-link object-set-chart__toggle"
                    onClick={() =>
                      setExpanded((current) => ({ ...current, [slot]: !current[slot] }))
                    }
                  >
                    {expanded[slot]
                      ? t('objectSet.chartShowLess')
                      : t('objectSet.chartShowMore', { count: (chart.values ?? []).length })}
                  </button>
                ) : null}
                {list && chart.truncated ? (
                  <span className="object-set-chart__more">{t('objectSet.chartTruncated', { count: (chart.values ?? []).length })}</span>
                ) : null}
                <ObjectSetChartMeta chart={chart} measureLabel={measureLabel} compareLabel={compare?.label ?? null} />
              </span>
              {onRemove || onMove || onSettings ? (
                <span
                  className="object-set-chart__actions"
                  onMouseDown={(event) => event.stopPropagation()}
                  draggable={false}
                  onDragStart={(event) => event.preventDefault()}
                >
                  {onSettings ? (
                    <button
                      type="button"
                      className="object-set-chart__action"
                      aria-expanded={Boolean(editing[slot])}
                      aria-label={t('objectSet.chartSettings')} title={t('objectSet.chartSettings')}
                      onClick={() => setEditing((current) => ({ ...current, [slot]: !current[slot] }))}
                    >
                      <SlidersHorizontal size={13} aria-hidden />
                    </button>
                  ) : null}
                  {canMove && onMove ? (
                    <>
                      <button
                        type="button"
                        className="object-set-chart__action"
                        aria-label={t('objectSet.chartMoveBack', { name: chart.prop })}
                        onClick={() => onMove(key, -1)}
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        className="object-set-chart__action"
                        aria-label={t('objectSet.chartMoveForward', { name: chart.prop })}
                        onClick={() => onMove(key, 1)}
                      >
                        ›
                      </button>
                    </>
                  ) : null}
                  {onRemove ? (
                    <button
                      type="button"
                      className="object-set-chart__action"
                      aria-label={t('objectSet.chartRemove', { name: title })}
                      onClick={() => onRemove(key)}
                    >
                      ×
                    </button>
                  ) : null}
                </span>
              ) : null}
            </figcaption>
            {editing[slot] && onSettings ? (
              <ObjectSetChartSettingsForm
                settings={chartSettings}
                prop={chart.prop}
                numeric={isHistogram(chart)}
                comparing={Boolean(compare)}
                options={options}
                onChange={(next) => onSettings(key, next)}
                onDone={() => setEditing((current) => ({ ...current, [slot]: false }))}
              />
            ) : (<>
            {chartSettings.kind === 'table' ? (
              <ObjectSetChartTable
                chart={chart}
                metric={chartSettings.metric}
                applied={applied}
                valueLabel={title}
                measureLabel={measureLabel}
                onPick={(value) => onPick(chart.prop, value)}
              />
            ) : chartSettings.kind === 'stat' ? (
              <>
                <p className="object-set-chart__stat">
                  {formatMeasure(setTotal(chart, chartSettings.metric))}
                </p>
                {compare && chart.values?.some((value) => value.baseline !== undefined) ? (
                  <p className="object-set-chart__stat-more">
                    {t('objectSet.chartComparedWith', { name: compare.label })}
                  </p>
                ) : null}
              </>
            ) : chartSettings.kind === 'pie' ? (
              <ResponsiveContainer width="100%" height={PLOT_HEIGHT}>
                <PieChart>
                  <Tooltip
                    formatter={(value, name) => [formatMeasure(Number(value)), String(name)]}
                  />
                  <Pie
                    data={data.slice(0, 8)}
                    dataKey="count"
                    nameKey="label"
                    innerRadius={36}
                    outerRadius={72}
                    onClick={(data, _index, event) => pickFromDatum(data, event)}
                  >
                    {data.slice(0, 8).map((entry) => (
                      <Cell key={entry.key} cursor="pointer" fill={fillFor(entry.selected)} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            ) : isIdentifierChart(chart) || looksLikeAnIdentifier(chart) ? (
              <ObjectSetChartNoDimension chart={chart} />
            ) : chart.cells ? (
              <CrossTab
                chart={chart}
                applied={applied}
                onPick={(value, splitValue) =>
                  onPickPair
                    ? onPickPair(chart.prop, value, chart.split ?? '', splitValue)
                    : onPick(chart.prop, value)
                }
              />
            ) : data.length === 0 ? (
              <p className="object-set-chart__empty">{t('objectSet.chartNoValues')}</p>
            ) : isTimeline(chart) ? (
              /* Periods have an order of their own: a trend line says "getting better or worse", which bars ranked
                 by size cannot say at all. */
              <ResponsiveContainer width="100%" height={PLOT_HEIGHT}>
                <LineChart data={data} margin={{ top: 8, right: 12, bottom: 4, left: 8 }}>
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis hide />
                  <Tooltip
                    cursor={{ stroke: 'var(--color-border)' }}
                    formatter={(value) => [
                      formatMeasure(Number(value)),
                      measureLabel ?? t('objectSet.chartCount'),
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="count"
                    stroke="var(--color-accent)"
                    strokeWidth={2}
                    dot={{ r: 3, fill: 'var(--color-accent)' }}
                    activeDot={{
                      r: 5,
                      onClick: (entry: unknown, _index: unknown, event?: unknown) =>
                        pickFromDatum(entry, event as { metaKey?: boolean; ctrlKey?: boolean }),
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : isHistogram(chart) ? (
              <>
                {/* An interval distribution is read across a number line, so it is drawn on one: bars side by side on
                    a category axis of intervals would look exactly like a value distribution. */}
                <ResponsiveContainer width="100%" height={PLOT_HEIGHT}>
                <BarChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: 8 }}>
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                    height={24}
                  />
                  <YAxis hide />
                  <Tooltip
                    cursor={{ fill: 'var(--color-bg-muted)' }}
                    formatter={(value) => [formatMeasure(Number(value)), t('objectSet.chartCount')]}
                  />
                  <Bar
                    dataKey="count"
                    radius={[3, 3, 0, 0]}
                    onClick={(data, _index, event) => pickFromDatum(data, event)}
                  >
                    {data.map((entry) => (
                      <Cell key={entry.key} cursor="pointer" fill={fillFor(entry.selected)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
              <div className="object-set-chart__range">
                <input
                  className="ds-control ds-control--compact"
                  type="number"
                  value={ranges[slot]?.from ?? String(chart.min ?? '')}
                  aria-label={t('objectSet.rangeFrom')}
                  onChange={(event) =>
                    setRanges((current) => ({
                      ...current,
                      [slot]: {
                        from: event.target.value,
                        to: current[slot]?.to ?? String(chart.max ?? ''),
                      },
                    }))
                  }
                />
                <span aria-hidden>–</span>
                <input
                  className="ds-control ds-control--compact"
                  type="number"
                  value={ranges[slot]?.to ?? String(chart.max ?? '')}
                  aria-label={t('objectSet.rangeTo')}
                  onChange={(event) =>
                    setRanges((current) => ({
                      ...current,
                      [slot]: {
                        from: current[slot]?.from ?? String(chart.min ?? ''),
                        to: event.target.value,
                      },
                    }))
                  }
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const from = ranges[slot]?.from ?? String(chart.min ?? '');
                    const to = ranges[slot]?.to ?? String(chart.max ?? '');
                    if (from !== '' && to !== '') {
                      onPickRange?.(chart.prop, Number(from), Number(to));
                    }
                  }}
                >
                  {t('objectSet.rangeApply')}
                </button>
              </div>
              </>
            ) : (
              <ResponsiveContainer width="100%" height={PLOT_HEIGHT}>
                <BarChart data={data} layout="vertical" margin={{ top: 4, right: 52, bottom: 4, left: 4 }}>
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={118}
                    tick={{ fontSize: 11, fill: 'var(--color-text-secondary)' }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                  />
                  <Tooltip
                    cursor={{ fill: 'var(--color-bg-muted)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const row = payload[0]?.payload as
                        | { label: string; count: number; baseline?: number; range?: string }
                        | undefined;
                      if (!row) return null;
                      return (
                        <div className="object-set-chart__tip">
                          <strong>{row.range ?? row.label}</strong>
                          <span>
                            {formatMeasure(row.count)} {measureLabel ?? t('objectSet.chartCount')}
                          </span>
                          {row.baseline !== undefined ? (
                            <>
                              <span>
                                {formatMeasure(row.baseline)}{' '}
                                {compare?.label ?? t('objectSet.chartBaseline')}
                              </span>
                              <span>{deltaLabel(row.count, row.baseline)}</span>
                            </>
                          ) : null}
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={18}
                    onClick={(data, _index, event) => pickFromDatum(data, event)}
                  >
                    {data.map((entry) => (
                      <Cell key={entry.key} cursor="pointer" fill={fillFor(entry.selected)} />
                    ))}
                    <LabelList
                      dataKey="count"
                      position="right"
                      offset={4}
                      formatter={(value: unknown) => formatMeasure(Number(value))}
                      style={{ fontSize: 11, fill: 'var(--color-text-secondary)' }}
                    />
                  </Bar>
                  {compare ? (
                    <Bar
                      dataKey="baseline"
                      fill="var(--color-border)"
                      radius={[0, 4, 4, 0]}
                      maxBarSize={18}
                    />
                  ) : null}
                </BarChart>
              </ResponsiveContainer>
            )}
            </>)}
          </figure>
        );
      })}
    </div>
  );
}

/** A chart on screen, its spec, and which card it is: the card survives a settings change, the key does not. */
type DrawnChart = { spec: ChartSpec; slot: number; chart: ObjectAggregateChart };

/** One height for every plot: a row of charts is read as a row, so it is drawn as one. */
const PLOT_HEIGHT = 180;

/* `--color-accent-subtle` is #f0fdfa — a bar in it is invisible on a card. `accent-muted` reads as a bar while
   leaving the selected one clearly stronger. */
function fillFor(selected: boolean) {
  return selected ? 'var(--color-accent)' : 'var(--color-accent-muted)';
}

/** recharts hands the row datum and the mouse event back; the datum carries the bar's own handler. */
function pickFromDatum(entry: unknown, event?: { metaKey?: boolean; ctrlKey?: boolean }) {
  const raw = entry as { payload?: { pick?: (extend?: boolean) => void } };
  raw?.payload?.pick?.(Boolean(event?.metaKey || event?.ctrlKey));
}

/**
 * A cross-tab: primary values as rows, the split values as columns. Stacked bars were the alternative and they lie at
 * this size — twenty-four groups over four categories is a rainbow nobody reads; a small matrix shows the shape.
 */
function CrossTab({
  chart,
  applied,
  onPick,
}: {
  chart: ObjectAggregateChart;
  applied: Set<string>;
  onPick: (prop: string, value: string, extend?: boolean) => void;
  /** A cross-tab cell is two conditions, not one: the row *and* the column. */
  onPickPair?: (prop: string, value: string, splitProp: string, splitValue: string) => void;
}) {
  const rows = [...new Set((chart.cells ?? []).map((cell) => cell.value))];
  const columns = [...new Set((chart.cells ?? []).map((cell) => cell.split))];
  const cellAt = (row: string, column: string) =>
    (chart.cells ?? []).find((cell) => cell.value === row && cell.split === column);
  const max = Math.max(1, ...(chart.cells ?? []).map((cell) => cell.count));
  const maxMeasure = Math.max(
    1,
    ...(chart.cells ?? []).map((cell) => Math.abs(cell.measure ?? 0))
  );
  return (
    <div className="object-set-crosstab-wrap" style={{ maxHeight: PLOT_HEIGHT, overflow: 'auto' }}>
      <table className="object-set-crosstab">
        <thead>
          <tr>
            <th scope="col">{chart.prop}</th>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row}>
              <th scope="row">{row}</th>
              {columns.map((column) => {
                const cell = cellAt(row, column);
                /* A measured cell shows the measure; the count is what the shading is based on when there is none. */
                const shown = cell?.measure ?? cell?.count ?? 0;
                const count = cell?.count ?? 0;
                const selected = applied.has(`${chart.prop}\u0000${row}`);
                return (
                  <td key={column}>
                    <button
                      type="button"
                      className="object-set-crosstab__cell"
                      style={{
                        opacity:
                          cell?.measure !== undefined && cell?.measure !== null
                            ? Math.max(0.2, Math.min(1, (cell.measure as number) / maxMeasure))
                            : count === 0
                              ? 0.35
                              : Math.max(0.45, count / max),
                      }}
                      onClick={() => onPick(row, column)}
                      title={`${row} · ${column}`}
                    >
                      <span className={selected ? 'is-selected' : undefined}>
                        {shown ? formatMeasure(Number(shown)) : '·'}
                      </span>
                      {cell?.baseline !== undefined ? (
                        /* A cell compared with another set says both numbers: the count, and where it moved from. */
                        <span className="object-set-crosstab__baseline">
                          {deltaLabel(count, cell.baseline)}
                        </span>
                      ) : null}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="object-set-crosstab__hint">{chart.split}</p>
    </div>
  );
}
