import type { ObjectTypeResponse } from '../../data/ontologyApi';

/**
 * The three facts a reader needs before trusting the screen: what the type is for, how large the set is, and how fresh
 * the mirror is. Written once so the page body is about behaviour, not string joining.
 */
export function explorationSubtitle(
  objectType: ObjectTypeResponse,
  total: number | null,
  t: (key: string, options?: Record<string, unknown>) => string
): string | undefined {
  /* The size of the set is stated exactly once, here: a second copy elsewhere is the same fact twice and readers
     start looking for the difference. */
  if (total === null) return objectType.description ?? undefined;
  const asOf = objectType.last_indexed_at
    ? t('objectSet.dataAsOf', { time: new Date(objectType.last_indexed_at).toLocaleString() })
    : t('objectSet.neverIndexed');
  return [objectType.description, t('objectSet.objectCount', { count: total }), asOf]
    .filter(Boolean)
    .join(' · ');
}

/**
 * What a **saved** exploration holds, in one line: the conditions and the layout it stores, when it last changed, and
 * who may open it. A saved exploration is more than a name, and two of them over the same type are otherwise
 * indistinguishable in a list.
 */
export function savedExplorationSummary(
  row: {
    filters: unknown[];
    layout: Record<string, unknown>;
    updated_at: string | null;
    owner_name?: string | null;
    mine?: boolean;
  },
  t: (key: string, options?: Record<string, unknown>) => string,
  /** What the charts were compared against, when the row stores a baseline. Resolved by the caller. */
  compareLabel?: string | null
): string {
  const charts = Array.isArray(row.layout?.charts) ? row.layout.charts.length : 0;
  const columns = Array.isArray(row.layout?.columns) ? row.layout.columns.length : 0;
  const parts = [
    t('objects.savedCharts', { count: charts }),
    t('objects.savedColumns', { count: columns }),
    t('objects.savedConditions', { count: row.filters.length }),
    /* The day, not the second: this is a card, and "8:46:41 PM" pushes the useful part out of view. */
    row.updated_at ? t('objects.savedUpdated', { time: new Date(row.updated_at).toLocaleDateString() }) : null,
    compareLabel ? t('objects.savedCompare', { name: compareLabel }) : null,
    /* Whose it is only matters when it is not mine: on my own rows the fact is the list I am looking at. */
    !row.mine && row.owner_name ? t('objects.savedOwner', { name: row.owner_name }) : null,
  ];
  return parts.filter(Boolean).join(' · ');
}
