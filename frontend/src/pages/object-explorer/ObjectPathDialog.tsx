import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { searchObjects } from '../../data/ontologyApi';
import { fetchObjectPath, type ObjectPathResponse } from '../../data/objectPathApi';
import { Dialog } from '../../styles/design-system/Dialog';
import { Loading } from '../../styles/design-system/Loading';
import type { ObjectViewState } from './useObjectView';

const MAX_HOPS = 4;

type PathHit = { typeId: string; typeName: string; id: string; label: string };

/**
 * How two objects are connected: pick the other one, get the shortest chain of links between them.
 *
 * "Why is this one related to that one" is a walk, not a property — the same question a rule's `path` asks. The
 * search is the ontology-wide object search (own fields only), because the target's type is not known up front.
 */
export function ObjectPathDialog({
  onClose,
  from,
  onOpenObject,
}: {
  onClose: () => void;
  from: { typeId: string; objectId: string; typeName: string; label: string };
  onOpenObject: (next: ObjectViewState) => void;
}) {
  const { t } = useTranslation('explore');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PathHit[]>([]);
  const [target, setTarget] = useState<PathHit | null>(null);
  const [path, setPath] = useState<ObjectPathResponse | null>(null);
  const [busy, setBusy] = useState(false);

  // The dialog mounts fresh each time it opens, so a search never leaks from one open to the next.
  useEffect(() => {
    const needle = query.trim();
    const timer = window.setTimeout(() => {
      if (!needle) {
        setHits([]);
        return;
      }
      void searchObjects({ q: needle, perType: 5 })
        .then((items) =>
          setHits(
            items.flatMap((item) =>
              item.sample.map((hit) => ({
                typeId: item.object_type_id,
                typeName: item.name,
                id: hit.id,
                label: hit.label ?? '',
              }))
            )
          )
        )
        .catch(() => setHits([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const choose = (hit: PathHit) => {
    setTarget(hit);
    setPath(null);
    setBusy(true);
    void fetchObjectPath(from.typeId, from.objectId, hit.typeId, hit.id, MAX_HOPS)
      .then(setPath)
      .catch(() => setPath(null))
      .finally(() => setBusy(false));
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('objectSet.objectPathTitle')}
      className="object-path-dialog"
      dismissOnOverlay
    >
      <div className="object-path">
        <p className="object-path__from">
          <span className="object-path__type">{from.typeName}</span>
          {from.label || from.objectId}
        </p>
        <input
          className="ds-control"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setTarget(null);
            setPath(null);
          }}
          placeholder={t('objectSet.objectPathPlaceholder')}
          aria-label={t('objectSet.objectPathPlaceholder')}
        />
        {hits.length > 0 && !target ? (
          <ul className="object-path__hits">
            {hits.map((hit) => (
              <li key={`${hit.typeId}:${hit.id}`}>
                <button type="button" className="object-path__hit" onClick={() => choose(hit)}>
                  <span className="object-path__hitType">{hit.typeName}</span>
                  <span>{hit.label || hit.id}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {busy ? <Loading label={t('objectSet.objectPathLoading')} /> : null}
        {!busy && path && !path.found ? (
          <p className="object-path__none">{t('objectSet.objectPathNone', { hops: MAX_HOPS })}</p>
        ) : null}
        {!busy && path && path.found ? (
          <ol className="object-path__chain">
            {path.nodes.map((node, index) => (
              <li key={`${node.type_id ?? 'x'}:${node.id}:${index}`} className="object-path__step">
                <button
                  type="button"
                  className="object-path__node"
                  onClick={() => {
                    if (!node.type_id) return;
                    onClose();
                    onOpenObject({ typeId: node.type_id, objectId: node.id });
                  }}
                >
                  <span className="object-path__type">{node.type_name}</span>
                  <span>{node.label || node.id}</span>
                </button>
                {index < path.links.length ? (
                  <span className="object-path__linkName">
                    {path.links[index].forward ? '→ ' : '← '}
                    {path.links[index].name}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        ) : null}
        {!busy && !path && hits.length === 0 ? (
          <p className="object-path__hint">{t('objectSet.objectPathHint')}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
