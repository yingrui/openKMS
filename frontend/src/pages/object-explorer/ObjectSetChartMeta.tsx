import { useTranslation } from 'react-i18next';
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import { intervalLabel, isHistogram } from './objectSetChartsModel';

/**
 * The small notes beside a chart's title: what it measures, what it is compared with, the interval range, and how
 * much of the set has a value at all.
 *
 * Beside the title rather than in the body because each one qualifies the whole chart, and a body has a shape to draw.
 */
export function ObjectSetChartMeta({
  chart,
  measureLabel,
  compareLabel,
}: {
  chart: ObjectAggregateChart;
  measureLabel: string | null;
  compareLabel?: string | null;
}) {
  const { t } = useTranslation('explore');
  const histogram = isHistogram(chart);
  const covered =
    histogram && chart.counted !== undefined && chart.total !== undefined
      ? chart.counted < chart.total
      : false;
  return (
    <>
      {measureLabel ? <span className="object-set-chart__more">{measureLabel}</span> : null}
      {compareLabel ? (
        <span className="object-set-chart__more">
          {t('objectSet.chartComparedWith', { name: compareLabel })}
        </span>
      ) : null}
      {histogram && chart.min !== undefined && chart.max !== undefined ? (
        <span className="object-set-chart__more">{intervalLabel(chart.min, chart.max)}</span>
      ) : null}
      {covered ? (
        <span className="object-set-chart__more">
          {t('objectSet.chartCoverage', { count: chart.counted, total: chart.total })}
        </span>
      ) : null}
    </>
  );
}
