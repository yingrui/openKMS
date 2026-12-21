import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { searchObjects, type ObjectTypeResponse } from '../../../data/ontologyApi';
import { ObjectDerivedFacts } from '../ObjectDerivedFacts';
import { cellText } from '../cellText';
import { derivedFacts, readableProps } from '../objectDerived';
import {
  countEdgesByType,
  countNodesByType,
  type GraphSnapshot,
} from './objectGraphModel';

export type RecentObject = { typeId: string; objectId: string; label: string };

type Hit = { typeId: string; typeName: string; objectId: string; label: string };

/**
 * The left column: Layers (what is on the canvas, and how to put something on it) and Selection (the object(s)
 * picked on the canvas). Search is the main way in — a type list would start from a vocabulary, not from a thing.
 */
export function GraphLeftPanel({
  tab,
  onTab,
  objectTypes,
  typeById,
  graph,
  selected,
  recent,
  colorForType,
  onAddObject,
  onAddType,
}: {
  tab: 'layers' | 'selection';
  onTab: (tab: 'layers' | 'selection') => void;
  objectTypes: ObjectTypeResponse[];
  typeById: Map<string, ObjectTypeResponse>;
  graph: GraphSnapshot;
  selected: Set<string>;
  recent: RecentObject[];
  colorForType: (typeId: string) => string;
  onAddObject: (typeId: string, objectId: string) => void;
  onAddType: (typeId: string) => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);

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
                objectId: hit.id,
                label: hit.label ?? '',
              }))
            )
          )
        )
        .catch(() => setHits([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const nodeCounts = countNodesByType(graph);
  const edgeCounts = countEdgesByType(graph);
  const selectedKeys = [...selected];
  const single = selectedKeys.length === 1 ? graph.nodes[selectedKeys[0]] : undefined;

  return (
    <aside className="object-graph__left">
      <div className="object-graph__tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'layers'}
          className={`object-graph__tab${tab === 'layers' ? ' object-graph__tab--active' : ''}`}
          onClick={() => onTab('layers')}
        >
          {t('graphTabLayers')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'selection'}
          className={`object-graph__tab${tab === 'selection' ? ' object-graph__tab--active' : ''}`}
          onClick={() => onTab('selection')}
        >
          {t('graphTabSelection')}
          {selected.size > 0 ? <span className="object-graph__tab-count">{selected.size}</span> : null}
        </button>
      </div>

      {tab === 'layers' ? (
        <div className="object-graph__panel">
          <input
            className="ds-control"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('graphSearchPlaceholder')}
            aria-label={t('graphSearchPlaceholder')}
          />
          {query.trim() && hits.length === 0 ? (
            <p className="object-graph__hint">{t('graphSearchEmpty')}</p>
          ) : null}
          {hits.length > 0 ? (
            <ul className="object-graph__hits">
              {hits.map((hit) => (
                <li key={`${hit.typeId}:${hit.objectId}`}>
                  <button
                    type="button"
                    className="object-graph__row"
                    onClick={() => {
                      onAddObject(hit.typeId, hit.objectId);
                      setQuery('');
                      setHits([]);
                    }}
                  >
                    <span className="object-graph__hit-type">{hit.typeName}</span>
                    <span className="object-graph__row-label">{hit.label || hit.objectId}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {recent.length > 0 ? (
            <section className="object-graph__section">
              <h3 className="object-graph__section-title">{t('graphRecentHeading')}</h3>
              <ul className="object-graph__list">
                {recent.map((entry) => (
                  <li key={`${entry.typeId}:${entry.objectId}`}>
                    <button
                      type="button"
                      className="object-graph__row"
                      onClick={() => onAddObject(entry.typeId, entry.objectId)}
                    >
                      <span
                        className="object-graph__swatch"
                        style={{ background: colorForType(entry.typeId) }}
                        aria-hidden
                      />
                      <span className="object-graph__row-label">{entry.label || entry.objectId}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {nodeCounts.length > 0 ? (
            <section className="object-graph__section">
              <h3 className="object-graph__section-title">{t('graphLegendNodes')}</h3>
              <ul className="object-graph__list">
                {nodeCounts.map((entry) => (
                  <li key={entry.typeId} className="object-graph__legend-row">
                    <span
                      className="object-graph__swatch"
                      style={{ background: colorForType(entry.typeId) }}
                      aria-hidden
                    />
                    <span className="object-graph__row-label">
                      {typeById.get(entry.typeId)?.name ?? entry.typeId}
                    </span>
                    <span className="object-graph__count">{entry.count}</span>
                  </li>
                ))}
              </ul>
              {edgeCounts.length > 0 ? (
                <>
                  <h3 className="object-graph__section-title">{t('graphLegendEdges')}</h3>
                  <ul className="object-graph__list">
                    {edgeCounts.map((entry) => (
                      <li key={entry.linkTypeId} className="object-graph__legend-row">
                        <span className="object-graph__row-label">{entry.name}</span>
                        <span className="object-graph__count">{entry.count}</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </section>
          ) : null}

          <section className="object-graph__section">
            <h3 className="object-graph__section-title">{t('graphTypesHeading')}</h3>
            <ul className="object-graph__list">
              {objectTypes.map((ot) => (
                <li key={ot.id}>
                  <button type="button" className="object-graph__row" onClick={() => onAddType(ot.id)}>
                    <span
                      className="object-graph__swatch"
                      style={{ background: colorForType(ot.id) }}
                      aria-hidden
                    />
                    <span className="object-graph__row-label">{ot.name}</span>
                    <span className="object-graph__count">{ot.instance_count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <div className="object-graph__panel">
          {selected.size === 0 ? (
            <p className="object-graph__hint">{t('graphSelectionEmpty')}</p>
          ) : single ? (
            <>
              <h2 className="object-graph__object-title">{single.label}</h2>
              <p className="object-graph__object-type">
                {typeById.get(single.typeId)?.name ?? single.typeId}
              </p>
              <ObjectDerivedFacts facts={derivedFacts(single.data ?? {})} />
              <dl className="object-graph__props">
                {readableProps(
                  single.data ?? {},
                  typeById.get(single.typeId) ?? null,
                  derivedFacts(single.data ?? {})
                ).map(([name, value]) => (
                  <div key={name} className="object-graph__prop">
                    <dt>{name}</dt>
                    <dd>{cellText(value)}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <>
              <p className="object-graph__hint">
                {t('graphSelectionCount', { count: selected.size })}
              </p>
              <ul className="object-graph__list">
                {selectedKeys.map((key) => {
                  const node = graph.nodes[key];
                  if (!node) return null;
                  return (
                    <li key={key} className="object-graph__legend-row">
                      <span
                        className="object-graph__swatch"
                        style={{ background: colorForType(node.typeId) }}
                        aria-hidden
                      />
                      <span className="object-graph__hit-type">
                        {typeById.get(node.typeId)?.name ?? node.typeId}
                      </span>
                      <span className="object-graph__row-label">{node.label}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
