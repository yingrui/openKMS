import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type {
  LinkTypeResponse,
  ObjectLinkGroup,
  ObjectTypeResponse,
} from '../../../data/ontologyApi';
import {
  createSearchAround,
  deleteSearchAround,
  fetchSearchArounds,
  fetchWalk,
  type SavedSearchAround,
  type WalkResponse,
} from '../../../data/objectPathApi';
import { ObjectSetFilters } from '../ObjectSetFilters';
import { linkGroupKey, type GraphNodeRecord } from './objectGraphModel';
import { SearchAroundSaveDialog } from './SearchAroundSaveDialog';

type RelationOption = {
  key: string;
  linkTypeId: string;
  name: string;
  direction: 'out' | 'in';
  targetTypeId: string;
  targetTypeName: string;
};

type WalkStepDraft = {
  uid: string;
  optionKey: string;
  linkTypeId: string;
  name: string;
  direction: 'out' | 'in';
  targetTypeId: string;
  targetTypeName: string;
  filters: string[];
  objectIds: string[];
};

let uidSeq = 0;
const nextUid = () => `step-${(uidSeq += 1)}`;

function stepFromGroup(group: ObjectLinkGroup): WalkStepDraft {
  return {
    uid: nextUid(),
    optionKey: linkGroupKey(group),
    linkTypeId: group.link_type_id,
    name: group.name,
    direction: group.direction === 'in' ? 'in' : 'out',
    targetTypeId: group.target_type_id,
    targetTypeName: group.target_type_name,
    filters: [],
    objectIds: [],
  };
}

/** The relations one can follow from a type: its outgoing links, and the incoming ones reversed. */
function optionsFromLinkTypes(linkTypes: LinkTypeResponse[], typeId: string): RelationOption[] {
  const out: RelationOption[] = [];
  for (const lt of linkTypes) {
    if (lt.source_object_type_id === typeId) {
      out.push({
        key: `${lt.id}|out|${lt.target_object_type_id}`,
        linkTypeId: lt.id,
        name: lt.name,
        direction: 'out',
        targetTypeId: lt.target_object_type_id,
        targetTypeName: lt.target_object_type_name ?? '',
      });
    }
    if (lt.target_object_type_id === typeId) {
      out.push({
        key: `${lt.id}|in|${lt.source_object_type_id}`,
        linkTypeId: lt.id,
        name: lt.name,
        direction: 'in',
        targetTypeId: lt.source_object_type_id,
        targetTypeName: lt.source_object_type_name ?? '',
      });
    }
  }
  return out;
}

/**
 * Vertex's Search Around panel: a docked column beside the canvas, one step at a time — and another step after it.
 *
 * Selected objects → relation → filters → resulting objects → `Add link` for the next hop. One `/walk` call walks the
 * whole chain, so a filter on a later step narrows the count of every earlier step, as in Vertex. Filters are the same
 * `prop:op:value` chips the object sets use (`ObjectSetFilters`).
 */
export function SearchAroundPanel({
  from,
  groups,
  linkTypes,
  initialGroup,
  typeById,
  colorForType,
  graphNodes,
  selectedNodeKeys,
  onClose,
  onAdd,
}: {
  from: { typeId: string; objectId: string; typeName: string; label: string };
  groups: ObjectLinkGroup[];
  linkTypes: LinkTypeResponse[];
  initialGroup: ObjectLinkGroup;
  typeById: Map<string, ObjectTypeResponse>;
  colorForType: (typeId: string) => string;
  /** The nodes on the canvas — the candidates for intersection objects, and their labels. */
  graphNodes: GraphNodeRecord[];
  selectedNodeKeys: Set<string>;
  onClose: () => void;
  onAdd: (result: WalkResponse) => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const [steps, setSteps] = useState<WalkStepDraft[]>(() => [stepFromGroup(initialGroup)]);
  const [result, setResult] = useState<WalkResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<SavedSearchAround[]>([]);
  const [loadedId, setLoadedId] = useState('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchSearchArounds(from.typeId)
      .then((rows) => {
        if (!cancelled) setSaved(rows);
      })
      .catch(() => {
        if (!cancelled) setSaved([]);
      });
    return () => {
      cancelled = true;
    };
  }, [from.typeId]);

  const loadSaved = (id: string) => {
    setLoadedId(id);
    if (!id) return;
    const entry = saved.find((row) => row.id === id);
    if (!entry) return;
    const drafts: WalkStepDraft[] = [];
    for (const step of entry.steps) {
      const link = linkTypes.find((lt) => lt.id === step.link_type_id);
      if (!link) return;
      const targetTypeId =
        step.direction === 'out' ? link.target_object_type_id : link.source_object_type_id;
      const targetTypeName =
        (step.direction === 'out'
          ? link.target_object_type_name
          : link.source_object_type_name) ?? '';
      drafts.push({
        uid: nextUid(),
        optionKey: `${link.id}|${step.direction}|${targetTypeId}`,
        linkTypeId: link.id,
        name: link.name,
        direction: step.direction,
        targetTypeId,
        targetTypeName,
        filters: step.filters,
        objectIds: step.object_ids ?? [],
      });
    }
    if (drafts.length > 0) setSteps(drafts);
  };

  const saveCurrent = (name: string) => {
    setSaving(true);
    void createSearchAround({
      name,
      object_type_id: from.typeId,
      steps: steps.map((step) => ({
        link_type_id: step.linkTypeId,
        direction: step.direction,
        filters: step.filters,
        object_ids: step.objectIds,
      })),
    })
      .then((created) => {
        setSaved((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        setLoadedId(created.id);
        setSaveOpen(false);
      })
      .catch(() => undefined)
      .finally(() => setSaving(false));
  };

  const removeSaved = () => {
    if (!loadedId) return;
    void deleteSearchAround(loadedId)
      .then(() => {
        setSaved((prev) => prev.filter((row) => row.id !== loadedId));
        setLoadedId('');
      })
      .catch(() => undefined);
  };

  const firstOptions: RelationOption[] = groups.map((group) => ({
    key: linkGroupKey(group),
    linkTypeId: group.link_type_id,
    name: group.name,
    direction: group.direction === 'in' ? 'in' : 'out',
    targetTypeId: group.target_type_id,
    targetTypeName: group.target_type_name,
  }));

  const optionsForStep = (index: number): RelationOption[] => {
    if (index === 0) return firstOptions.length > 0 ? firstOptions : [
      {
        key: `${initialGroup.link_type_id}|${initialGroup.direction}|${initialGroup.target_type_id}`,
        linkTypeId: initialGroup.link_type_id,
        name: initialGroup.name,
        direction: initialGroup.direction === 'in' ? 'in' : 'out',
        targetTypeId: initialGroup.target_type_id,
        targetTypeName: initialGroup.target_type_name,
      },
    ];
    const prevTypeId = steps[index - 1]?.targetTypeId ?? '';
    return optionsFromLinkTypes(linkTypes, prevTypeId);
  };

  /* The payload as a string is the effect's dependency: a fresh array every render would refetch on every keystroke
     of unrelated state, and the walk only depends on what is serialized here. */
  const payloadKey = JSON.stringify(
    steps.map((step) => ({
      link_type_id: step.linkTypeId,
      direction: step.direction,
      filters: step.filters,
      object_ids: step.objectIds,
    }))
  );

  /* Run the walk whenever a relation or a filter changes (debounced; one fetch per pause in typing). */
  useEffect(() => {
    let cancelled = false;
    const payload = JSON.parse(payloadKey) as {
      link_type_id: string;
      direction: 'out' | 'in';
      filters: string[];
      object_ids: string[];
    }[];
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetchWalk(from.typeId, from.objectId, payload)
        .then((res) => {
          if (!cancelled) setResult(res);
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
  }, [from.typeId, from.objectId, payloadKey]);

  const changeRelation = (index: number, optionKey: string) => {
    const option = optionsForStep(index).find((entry) => entry.key === optionKey);
    if (!option) return;
    setSteps((prev) =>
      prev.map((step, i) =>
        i === index
          ? {
              ...step,
              optionKey: option.key,
              linkTypeId: option.linkTypeId,
              name: option.name,
              direction: option.direction,
              targetTypeId: option.targetTypeId,
              targetTypeName: option.targetTypeName,
              filters: [],
              objectIds: [],
            }
          : step
      )
    );
  };

  const addStep = () => {
    const prevTypeId = steps[steps.length - 1]?.targetTypeId ?? from.typeId;
    const options = optionsFromLinkTypes(linkTypes, prevTypeId);
    if (options.length === 0) return;
    const option = options[0];
    setSteps((prev) => [
      ...prev,
      {
        uid: nextUid(),
        optionKey: option.key,
        linkTypeId: option.linkTypeId,
        name: option.name,
        direction: option.direction,
        targetTypeId: option.targetTypeId,
        targetTypeName: option.targetTypeName,
        filters: [],
        objectIds: [],
      },
    ]);
  };

  const removeStep = (index: number) => {
    setSteps((prev) => prev.filter((_, i) => i !== index));
  };

  const setFilters = (index: number, filters: string[]) => {
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, filters } : step)));
  };

  const setObjectIds = (index: number, objectIds: string[]) => {
    setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, objectIds } : step)));
  };

  const nodeLabelOf = (typeId: string, objectId: string): string => {
    const node = graphNodes.find((n) => n.typeId === typeId && n.objectId === objectId);
    return node ? node.label : objectId;
  };

  const lastTypeId = steps[steps.length - 1]?.targetTypeId ?? '';
  const canAddStep =
    steps.length < 4 && optionsFromLinkTypes(linkTypes, lastTypeId).length > 0;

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
      <div className="object-graph__sider-bar">
        <select
          className="ds-control"
          value={loadedId}
          onChange={(e) => loadSaved(e.target.value)}
          aria-label={t('graphSavedArounds')}
        >
          <option value="">{t('graphAroundCurrent')}</option>
          {saved.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setSaveOpen(true)}
        >
          {t('graphSaveAround')}
        </button>
        {loadedId ? (
          <button
            type="button"
            className="ds-icon-button"
            onClick={removeSaved}
            title={t('graphDeleteAround')}
            aria-label={t('graphDeleteAround')}
          >
            <X size={14} aria-hidden />
          </button>
        ) : null}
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

        {steps.map((step, index) => {
          const options = optionsForStep(index);
          const targetType = typeById.get(step.targetTypeId) ?? null;
          const count = result?.counts?.[index];
          return (
            <div key={step.uid} className="object-graph__step-wrap">
              <div className="object-graph__arrow" aria-hidden>
                ↓
              </div>
              <div className="object-graph__step">
                <div className="object-graph__step-head">
                  <h3 className="object-graph__step-label">
                    {t('graphStep', { n: index + 1 })}
                  </h3>
                  {steps.length > 1 ? (
                    <button
                      type="button"
                      className="ds-icon-button"
                      onClick={() => removeStep(index)}
                      title={t('graphRemoveStep')}
                      aria-label={t('graphRemoveStep')}
                    >
                      <X size={13} aria-hidden />
                    </button>
                  ) : null}
                </div>

                <label className="object-graph__step-label" htmlFor={`object-graph-relation-${step.uid}`}>
                  {t('graphRelation')}
                </label>
                <select
                  id={`object-graph-relation-${step.uid}`}
                  className="ds-control"
                  value={step.optionKey}
                  onChange={(e) => changeRelation(index, e.target.value)}
                >
                  {options.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.direction === 'out' ? '→' : '←'} {option.name} · {option.targetTypeName}
                    </option>
                  ))}
                </select>

                <h3 className="object-graph__step-label">{t('graphFilters')}</h3>
                <ObjectSetFilters
                  filters={step.filters}
                  properties={targetType?.properties ?? []}
                  typeId={step.targetTypeId}
                  emptyHint={t('graphFilterEmpty')}
                  onChange={(next) => setFilters(index, next)}
                />

                <h3 className="object-graph__step-label">{t('graphIntersection')}</h3>
                {step.objectIds.length > 0 ? (
                  <ul className="object-graph__chips">
                    {step.objectIds.map((objectId) => (
                      <li key={objectId} className="object-graph__chip">
                        <span>{nodeLabelOf(step.targetTypeId, objectId)}</span>
                        <button
                          type="button"
                          className="ds-icon-button"
                          onClick={() =>
                            setObjectIds(
                              index,
                              step.objectIds.filter((id) => id !== objectId)
                            )
                          }
                          aria-label={t('graphIntersectionRemove', {
                            name: nodeLabelOf(step.targetTypeId, objectId),
                          })}
                        >
                          <X size={11} aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="object-graph__hint">{t('graphIntersectionNone')}</p>
                )}
                <button
                  type="button"
                  className="btn-link object-graph__use-selected"
                  disabled={
                    graphNodes.filter(
                      (n) => n.typeId === step.targetTypeId && selectedNodeKeys.has(n.key)
                    ).length === 0
                  }
                  onClick={() =>
                    setObjectIds(
                      index,
                      graphNodes
                        .filter(
                          (n) => n.typeId === step.targetTypeId && selectedNodeKeys.has(n.key)
                        )
                        .map((n) => n.objectId)
                    )
                  }
                >
                  {t('graphIntersectionUseSelected', {
                    count: graphNodes.filter(
                      (n) => n.typeId === step.targetTypeId && selectedNodeKeys.has(n.key)
                    ).length,
                  })}
                </button>

                <h3 className="object-graph__step-label">{t('graphResultingObjects')}</h3>
                <div className="object-graph__pill">
                  <span
                    className="object-graph__swatch"
                    style={{ background: colorForType(step.targetTypeId) }}
                    aria-hidden
                  />
                  <span className="object-graph__hit-type">{step.targetTypeName}</span>
                  <span className="object-graph__step-count">
                    {loading || count === undefined ? '…' : count}
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          className="btn btn-secondary btn-sm object-graph__add-step"
          onClick={addStep}
          disabled={!canAddStep}
        >
          <Plus size={13} aria-hidden />
          {t('graphAddLink')}
        </button>
      </div>
      {saveOpen ? (
        <SearchAroundSaveDialog
          saving={saving}
          onSave={saveCurrent}
          onClose={() => setSaveOpen(false)}
        />
      ) : null}
      <div className="object-graph__sider-foot">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={loading || !result || result.nodes.length === 0}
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
