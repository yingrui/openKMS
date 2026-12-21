import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { searchObjects } from '../../../data/ontologyApi';
import { Dialog } from '../../../styles/design-system/Dialog';

type Hit = { typeId: string; typeName: string; objectId: string; label: string };

/**
 * The object search pop-up behind "Add object" (Vertex's `+ Add object`): type, pick one object, it is on the canvas.
 * One object is a complete answer — the first node is where a graph starts.
 */
export function AddObjectDialog({
  onClose,
  onPick,
  colorForType,
}: {
  onClose: () => void;
  onPick: (typeId: string, objectId: string) => void;
  colorForType: (typeId: string) => string;
}) {
  const { t } = useTranslation('objectExplorer');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const needle = query.trim();
    const timer = window.setTimeout(() => {
      if (!needle) {
        setHits([]);
        setSearched(false);
        return;
      }
      void searchObjects({ q: needle, perType: 5 })
        .then((items) => {
          setHits(
            items.flatMap((item) =>
              item.sample.map((hit) => ({
                typeId: item.object_type_id,
                typeName: item.name,
                objectId: hit.id,
                label: hit.label ?? '',
              }))
            )
          );
          setSearched(true);
        })
        .catch(() => {
          setHits([]);
          setSearched(true);
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={t('graphAddObject')}
      className="object-graph__add-dialog"
      dismissOnOverlay
    >
      <div className="object-graph__add">
        <input
          className="ds-control"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('graphSearchPlaceholder')}
          aria-label={t('graphSearchPlaceholder')}
        />
        {hits.length === 0 ? (
          <p className="object-graph__hint">
            {query.trim() && searched ? t('graphSearchEmpty') : t('graphAddSearchHint')}
          </p>
        ) : (
          <ul className="object-graph__hits">
            {hits.map((hit) => (
              <li key={`${hit.typeId}:${hit.objectId}`}>
                <button
                  type="button"
                  className="object-graph__row"
                  onClick={() => onPick(hit.typeId, hit.objectId)}
                >
                  <span
                    className="object-graph__swatch"
                    style={{ background: colorForType(hit.typeId) }}
                    aria-hidden
                  />
                  <span className="object-graph__hit-type">{hit.typeName}</span>
                  <span className="object-graph__row-label">{hit.label || hit.objectId}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
