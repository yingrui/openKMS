/** The summary a statistics table puts at the bottom: one number per column, over the whole set. */
export interface ChartSummary {
  /** Objects behind the rows (those that have a value). */
  objects: number;
  /** The measure over the whole set, when the metric permits combining the groups. */
  measure: number | null;
}

/**
 * The bottom row of a statistics table.
 *
 * Each group carries its own aggregate, and combining them back into one number is only possible for some metrics:
 * sums add, a mean is re-weighted by its group's size, min/max are min/max of the groups. A percentile or a comparison
 * cannot be combined, and says so instead of averaging averages.
 */
export function chartSummary(
  rows: { count: number; measure?: number }[],
  metric: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'p50' | 'p90' | 'linked' | 'unique' | undefined
): ChartSummary {
  const objects = rows.reduce((sum, row) => sum + row.count, 0);
  const measured = rows.filter((row) => row.measure !== undefined);
  if (metric === undefined || metric === 'count' || metric === 'linked' || metric === 'unique') {
    return { objects, measure: null };
  }
  if (measured.length === 0) return { objects, measure: null };
  if (metric === 'avg') {
    const weight = measured.reduce((sum, row) => sum + row.count, 0);
    if (weight === 0) return { objects, measure: null };
    return {
      objects,
      measure: measured.reduce((sum, row) => sum + (row.measure ?? 0) * row.count, 0) / weight,
    };
  }
  if (metric === 'min') return { objects, measure: Math.min(...measured.map((row) => row.measure ?? 0)) };
  if (metric === 'max') return { objects, measure: Math.max(...measured.map((row) => row.measure ?? 0)) };
  if (metric === 'sum') return { objects, measure: measured.reduce((sum, row) => sum + (row.measure ?? 0), 0) };
  /* p50 / p90: a percentile of the whole set is not derivable from the percentiles of its groups. */
  return { objects, measure: null };
}
