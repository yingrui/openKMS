import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import { chartSummary, type ChartSummary } from './objectSetTable';
import type { ChartSettings } from './objectSetChartsModel';

type Column = 'value' | 'count' | 'measure';

/**
 * A value distribution as a table: one row per group, sortable columns, and a summary row.
 *
 * The matrix (cross-tab) answers "two dimensions at once"; this answers "per group, how much" — the difference between
 * a heat map and a statistics table. Sorting and the summary are local: the numbers are already here.
 */
export function ObjectSetChartTable({
  chart,
  metric,
  applied,
  valueLabel,
  measureLabel,
  onPick,
}: {
  chart: ObjectAggregateChart;
  /** The metric the chart was asked for: a summary row can only combine some of them. */
  metric: ChartSettings['metric'];
  applied: Set<string>;
  valueLabel: string;
  measureLabel: string | null;
  onPick: (value: string) => void;
}) {
  const { t } = useTranslation('explore');
  const values = chart.values ?? [];
  const rows = values.map((value) => ({
    label: value.value,
    count: value.count,
    measure: value.measure,
    selected: applied.has(`${chart.prop}\u0000${value.value}`),
  }));
  const summary: ChartSummary = chartSummary(values, metric);
  const [sort, setSort] = useState<{ column: Column; desc: boolean }>({ column: 'count', desc: true });
  const sorted = useMemo(() => {
    const list = [...rows].sort((a, b) => {
      const left = sort.column === 'value' ? a.label : sort.column === 'count' ? a.count : (a.measure ?? -Infinity);
      const right = sort.column === 'value' ? b.label : sort.column === 'count' ? b.count : (b.measure ?? -Infinity);
      const order = typeof left === 'string' || typeof right === 'string'
        ? String(left).localeCompare(String(right))
        : Number(left) - Number(right);
      return sort.desc ? -order : order;
    });
    return list;
  }, [rows, sort]);

  const header = (column: Column, label: string) => (
    <th scope="col">
      <button
        type="button"
        className="object-set-sort"
        aria-sort={sort.column === column ? (sort.desc ? 'descending' : 'ascending') : 'none'}
        onClick={() => setSort((current) => ({ column, desc: current.column === column ? !current.desc : true }))}
      >
        {label}
        {sort.column === column ? (sort.desc ? ' ↓' : ' ↑') : ''}
      </button>
    </th>
  );

  return (
    <div className="object-set-table-chart">
      <table className="ds-table">
        <thead>
          <tr>
            {header('value', valueLabel)}
            {header('count', t('objectSet.chartCount'))}
            {measureLabel ? header('measure', measureLabel) : null}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={row.label}
              className={row.selected ? 'is-selected' : undefined}
              onClick={() => onPick(row.label)}
            >
              <td>{row.label}</td>
              <td>{row.count}</td>
              {measureLabel ? <td>{row.measure ?? '—'}</td> : null}
            </tr>
          ))}
        </tbody>
        {/* A cut list has no total to state: its summary would describe the twenty values that fit, not the set. */}
        {chart.truncated ? null : (
          <tfoot>
            <tr>
              <td>{t('objectSet.chartSummary')}</td>
              <td>{summary.objects}</td>
              {measureLabel ? <td>{summary.measure ?? '—'}</td> : null}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
