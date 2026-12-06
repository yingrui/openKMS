import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  Legend,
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
import { NO_ANIMATION, PLOT_HEIGHT, countTooltip, fillFor } from './chartDrawing';
import { bucketsFor, chartBars, chartSlices, selectedBars, type ChartDatum } from './chartData';
import { ObjectSetChartSettingsForm } from './ObjectSetChartSettings';
import {
  chartKey,
  deltaLabel,
  formatMeasure,
  groupBySettings,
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
  /* A refused question and an unreachable graph are different failures: one is the request's, the other the
     server's, and the reader looks in a different place for each. */
  const [failed, setFailed] = useState<{ message: string; refused: boolean } | null>(null);

  /* Settings are part of the request, so charts that share them travel in one call and keep their order. */
  /* A metric without its measure is a half-written chart: asking for it would answer "needs a measure" before the
     reader has had the chance to pick one. `linked` and `unique` count things that name themselves, so they have no
     measure to wait for — leaving them out here made a saved "distinct products" card vanish without a word. */
  const measured = (spec: ChartSpec) =>
    !spec.metric || spec.metric === 'count' || spec.metric === 'linked' || spec.metric === 'unique' || spec.measure;
  const ready = useMemo(() => specs.filter(measured), [specs]);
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
            buckets: bucketsFor(group.settings),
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
      const status = (error as { status?: number }).status;
      setFailed({
        message: error instanceof Error ? error.message : '',
        refused: status !== undefined && status < 500,
      });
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
    return failed !== null ? (
      <EmptyState
        title={t(failed.refused ? 'objectSet.chartsRefused' : 'objectSet.chartsFailed')}
        description={failed.message || undefined}
      />
    ) : (
      <EmptyState title={t('objectSet.chartsEmpty')} />
    );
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
          ? t(`objectSet.metric${chartSettings.metric[0].toUpperCase()}${chartSettings.metric.slice(1)}`)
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
        /* One bar list for every shape: a value bar narrows to one value, an interval bar to a range. Memoised on the
           chart object, so an unrelated re-render does not look like new data to recharts (which hides the value labels
           while it animates). */
        const data = chartBars(chart, Boolean(expanded[key]));
        const slices = chartSlices(chart);
        const selected = selectedBars(chart, applied);
        /* A click reads the datum's own key instead of a closure parked in it: a closure is a new object every render,
           which is exactly what made the array a new reference. */
        const pickEntry = (entry: unknown, event?: { metaKey?: boolean; ctrlKey?: boolean }) => {
          const payload = (entry as { payload?: ChartDatum }).payload;
          if (!payload) return;
          if (payload.from !== undefined && payload.to !== undefined) {
            onPickRange?.(chart.prop, payload.from, payload.to);
            return;
          }
          onPick(chart.prop, payload.key, Boolean(event?.metaKey || event?.ctrlKey));
        };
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
                {/* "Show all" is for a card that lists values. A single value or a pie shows what it decided to show. */}
                {list && (chartSettings.kind ?? 'bars') === 'bars' && (chart.values ?? []).length > 12 ? (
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
                {list && (chartSettings.kind ?? 'bars') === 'bars' && chart.truncated ? (
                  <span className="object-set-chart__more">
                    {t('objectSet.chartTruncated', { count: (chart.values ?? []).length })}
                  </span>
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
                numeric={isHistogram(chart) && (chartSettings.kind ?? 'bars') === 'bars'}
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
                  <Tooltip formatter={(value, name) => countTooltip(value, String(name))} />
                  <Pie
                    data={slices}
                    {...NO_ANIMATION}
                    dataKey="count"
                    nameKey="label"
                    innerRadius={36}
                    outerRadius={72}
                    onClick={(data, _index, event) => pickEntry(data, event)}
                  >
                    {slices.map((entry, index) => (
                      /* A pie's slices are categories, not one measure: each gets its own colour, and "already a
                         condition" is a ring rather than a fill — two slices in the accent colour say nothing. */
                      <Cell
                        key={entry.key}
                        cursor="pointer"
                        fill={`var(--finding-series-${(index % 8) + 1})`}
                        stroke={selected.has(entry.key) ? 'var(--color-text)' : 'none'}
                        strokeWidth={selected.has(entry.key) ? 2 : 0}
                      />
                    ))}
                  </Pie>
                  <Legend verticalAlign="bottom" height={22} iconType="circle" iconSize={7} />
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
                    formatter={(value) => countTooltip(value, measureLabel)}
                  />
                  <Line
                    type="monotone"
                    dataKey="count"
                    {...NO_ANIMATION}
                    stroke="var(--color-accent)"
                    strokeWidth={2}
                    dot={{ r: 3, fill: 'var(--color-accent)' }}
                    activeDot={{
                      r: 5,
                      onClick: (entry: unknown, _index: unknown, event?: unknown) =>
                        pickEntry(entry, event as { metaKey?: boolean; ctrlKey?: boolean }),
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : isHistogram(chart) && (chartSettings.kind ?? 'bars') === 'bars' ? (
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
                    formatter={(value) => countTooltip(value)}
                  />
                  <Bar
                    dataKey="count"
                    radius={[3, 3, 0, 0]}
                    {...NO_ANIMATION}
                    onClick={(data, _index, event) => pickEntry(data, event)}
                  >
                    {data.map((entry) => (
                      <Cell key={entry.key} cursor="pointer" fill={fillFor(selected.has(entry.key))} />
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
                    {...NO_ANIMATION}
                    maxBarSize={18}
                    onClick={(data, _index, event) => pickEntry(data, event)}
                  >
                    {data.map((entry) => (
                      <Cell key={entry.key} cursor="pointer" fill={fillFor(selected.has(entry.key))} />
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
                      {...NO_ANIMATION}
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
