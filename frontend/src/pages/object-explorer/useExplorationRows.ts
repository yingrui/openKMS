import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchObjectInstances, type ObjectInstanceResponse } from '../../data/ontologyApi';
import type { Perspective } from './objectSetUrl';
import { PREVIEW_ROWS } from './useRowPaging';

/**
 * The set's rows, as both views need them.
 *
 * One request answers both: Explore takes twenty rows for its rail, Results takes a page of the table, and each orders
 * them by its own sort. They are the same objects either way — a second request per view would be a second truth about
 * what the set contains.
 */
export function useExplorationRows({
  typeId,
  search,
  filters,
  perspective,
  sort,
  previewSort,
  rowLimit,
}: {
  typeId: string;
  search: string;
  filters: string[];
  perspective: Perspective;
  sort: string;
  previewSort: string;
  rowLimit: number;
}) {
  const { t } = useTranslation('explore');
  const [instances, setInstances] = useState<ObjectInstanceResponse[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!typeId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchObjectInstances(typeId, {
        search: search.trim() || undefined,
        filters,
        sort: (perspective === 'results' ? sort : previewSort) || undefined,
        limit: perspective === 'results' ? rowLimit : PREVIEW_ROWS,
      });
      setInstances(res.items);
      setTotal(res.total);
    } catch (e: unknown) {
      setInstances([]);
      setTotal(null);
      setError(e instanceof Error ? e.message : t('objectSet.rowsFailed'));
    } finally {
      setLoading(false);
    }
  }, [typeId, search, filters, perspective, previewSort, sort, rowLimit, t]);

  useEffect(() => {
    void load();
  }, [load]);

  return { instances, total, loading, error, load };
}
