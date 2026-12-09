import { useTranslation } from 'react-i18next';
import { chartObjects, isIdentifierChart, looksLikeAnIdentifier } from './objectSetChartsModel';
import type { ObjectAggregateChart } from '../../data/ontologyApi';

/**
 * The card for a property that cannot be grouped — a sentence instead of bars.
 *
 * Two versions, because the evidence differs: a **complete** distribution can say "each of the 82 objects has its own
 * value"; a list cut at the chart's limit cannot (counting the distinct values globally means a second full scan, and
 * the aggregation state for it is O(distinct) anyway), so it says what it saw and that more exists.
 */
export function ObjectSetChartNoDimension({ chart }: { chart: ObjectAggregateChart }) {
  const { t } = useTranslation('explore');
  if (isIdentifierChart(chart)) {
    return (
      <p className="object-set-chart__empty">
        {t('objectSet.chartEveryObjectDiffersCount', { count: chartObjects(chart) })}
      </p>
    );
  }
  if (!looksLikeAnIdentifier(chart)) return null;
  return (
    <p className="object-set-chart__empty">
      {t('objectSet.chartValuesAreUniqueHere', { count: (chart.values ?? []).length })}
    </p>
  );
}
