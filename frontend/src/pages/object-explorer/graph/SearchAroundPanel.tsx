import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  fetchObjectLinks,
  type ObjectLinkGroup,
  type ObjectTypeResponse,
} from '../../../data/ontologyApi';
import { ObjectSetFilters } from '../ObjectSetFilters';
import { linkGroupKey } from './objectGraphModel';

/**
 * Vertex's Search Around panel: a docked column beside the canvas, one step at a time.
 *
 * Selected objects → relation → filters → resulting objects → Add to canvas. The conditions are the same
 * `prop:op:value` chips the object sets use (`ObjectSetFilters`) and travel to `/links` as `f=…`, so the count under
 * them is exactly what ends up on the canvas. The relation is switchable here — the menu picked one to open it with.
 */
export function SearchAroundPanel({
  from,
  groups,
  initialGroup,
  typeById,
  colorForType,
  onClose,
  onAdd,
}: {
  from: { typeId: string; objectId: string; typeName: string; label: string };
  groups: ObjectLinkGroup[];
  initialGroup: ObjectLinkGroup;
  typeById: Map<string, ObjectTypeResponse>;
  colorForType: (typeId: string) => string;
  onClose: () => void;
  onAdd: (group: ObjectLinkGroup) => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const options = groups.length > 0 ? groups : [initialGroup];
  const [chosenKey, setChosenKey] = useState(() => linkGroupKey(initialGroup));
  const [filters, setFilters] = useState<string[]>([]);
  const [result, setResult] = useState<ObjectLinkGroup | null>(initialGroup);
  const [loading, setLoading] = useState(false);

  const chosen = options.find((group) => linkGroupKey(group) === chosenKey) ?? options[0];
  const chosenLinkId = chosen.link_type_id;
  const chosenDirection = chosen.direction;
  const chosenTarget = chosen.target_type_id;
  const targetType = typeById.get(chosenTarget) ?? null;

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
              (group) =>
                group.link_type_id === chosenLinkId &&
                group.direction === chosenDirection &&
                group.target_type_id === chosenTarget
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
  }, [from.typeId, from.objectId, chosenLinkId, chosenDirection, chosenTarget, filterKey]);

  const total = result ? (result.count ?? result.objects.length) : 0;

  return (
    <aside className="object-graph__sider" aria-label={t('graphSearchAround')}>
      <div className="object-graph__sider-head">
        <h2 className="object-graph__sider-title">{t('graphSearchAround')}</h2>
        <button
          type="button"
          className="ds-icon-button"
          onClick={onClose}
          title={t('graphClosePanel')}
          aria-label={t('graphClosePanel')}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div className="object-graph__sider-body">
        <h3 className="object-graph__step-label">{t('graphStartingObjects')}</h3>
        <div className="object-graph__pill">
          <span
            className="object-graph__swatch"
            style={{ background: colorForType(from.typeId) }}
            aria-hidden
          />
          <span className="object-graph__hit-type">{from.typeName}</span>
          <span className="object-graph__pill-label">{from.label || from.objectId}</span>
          <span className="object-graph__step-count">1</span>
        </div>

        <div className="object-graph__arrow" aria-hidden>
          ↓
        </div>

        <div className="object-graph__step">
          <label className="object-graph__step-label" htmlFor="object-graph-relation">
            {t('graphRelation')}
          </label>
          <select
            id="object-graph-relation"
            className="ds-control"
            value={chosenKey}
            onChange={(e) => {
              setChosenKey(e.target.value);
              setFilters([]);
            }}
          >
            {options.map((group) => (
              <option key={linkGroupKey(group)} value={linkGroupKey(group)}>
                {group.direction === 'out' ? '→' : '←'} {group.name} · {group.target_type_name}
              </option>
            ))}
          </select>

          <h3 className="object-graph__step-label">{t('graphFilters')}</h3>
          <ObjectSetFilters
            filters={filters}
            properties={targetType?.properties ?? []}
            typeId={chosenTarget}
            emptyHint={t('graphFilterEmpty')}
            onChange={setFilters}
          />

          <h3 className="object-graph__step-label">{t('graphResultingObjects')}</h3>
          <div className="object-graph__pill">
            <span
              className="object-graph__swatch"
              style={{ background: colorForType(chosenTarget) }}
              aria-hidden
            />
            <span className="object-graph__hit-type">{chosen.target_type_name}</span>
            <span className="object-graph__step-count">{loading ? '…' : total}</span>
          </div>
        </div>
      </div>
      <div className="object-graph__sider-foot">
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
    </aside>
  );
}
