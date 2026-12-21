import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchObjectLinks, type ObjectLinkGroup, type ObjectTypeResponse } from '../../../data/ontologyApi';
import { Dialog } from '../../../styles/design-system/Dialog';
import { ObjectSetFilters } from '../ObjectSetFilters';

/**
 * Search Around with conditions: choose filters on the neighbouring objects, see how many remain, add them.
 *
 * Vertex calls this the Search Around panel ("Add filter" → "Resulting Objects" → "Add to graph"). The conditions are
 * the same `prop:op:value` vocabulary the object sets use (`ObjectSetFilters`), sent to `/links` as `f=…`, so what
 * the panel counts is exactly what ends up on the canvas.
 */
export function SearchAroundDialog({
  from,
  group,
  targetType,
  onClose,
  onAdd,
}: {
  from: { typeId: string; objectId: string; typeName: string; label: string };
  group: ObjectLinkGroup;
  targetType: ObjectTypeResponse | null;
  onClose: () => void;
  onAdd: (group: ObjectLinkGroup) => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const [filters, setFilters] = useState<string[]>([]);
  const [result, setResult] = useState<ObjectLinkGroup | null>(group);
  const [loading, setLoading] = useState(false);

  const filterKey = filters.join('|');
  useEffect(() => {
    let cancelled = false;
    const list = filterKey ? filterKey.split('|') : [];
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetchObjectLinks(from.typeId, from.objectId, { perLink: 25, filters: list })
        .then((res) => {
          if (cancelled) return;
          const found =
            res.items.find(
              (g) =>
                g.link_type_id === group.link_type_id &&
                g.direction === group.direction &&
                g.target_type_id === group.target_type_id
            ) ?? null;
          setResult(found);
        })
        .catch(() => {
          if (!cancelled) setResult(null);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [from.typeId, from.objectId, group.link_type_id, group.direction, group.target_type_id, filterKey]);

  const total = result ? (result.count ?? result.objects.length) : 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('graphSearchAround')}
      className="object-graph__filter-dialog"
      dismissOnOverlay
    >
      <div className="object-graph__filter">
        <p className="object-graph__filter-from">
          <span className="object-graph__hit-type">{from.typeName}</span>
          <span>{from.label || from.objectId}</span>
          <span className="object-graph__menu-dir" aria-hidden>
            {group.direction === 'out' ? '→' : '←'}
          </span>
          <span className="object-graph__menu-via">{group.name}</span>
          <span className="object-graph__hit-type">{group.target_type_name}</span>
        </p>

        <ObjectSetFilters
          filters={filters}
          properties={targetType?.properties ?? []}
          typeId={group.target_type_id}
          emptyHint={t('graphFilterEmpty')}
          onChange={setFilters}
        />

        <p className="object-graph__filter-count" role="status">
          {loading ? t('graphLoading') : t('graphFilterCount', { count: total })}
        </p>

        <div className="object-graph__filter-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={loading || !result || result.objects.length === 0}
            onClick={() => {
              if (result) onAdd(result);
              onClose();
            }}
          >
            {t('graphAddToCanvas')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
