import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CheckList, CheckListItem } from '../../styles/design-system';
import {
  fetchObjectTypeFamily,
  fetchObjectTypes,
  setObjectTypeParents,
  type ObjectTypeFamily,
  type ObjectTypeResponse,
} from '../../data/ontologyApi';
import { EntityViewPanel } from '../shared/EntityViewShell';

/**
 * "A 重疾险 is a 保险产品" — the one hierarchy the ontology layer has.
 *
 * Why it is here rather than a page of its own: a parent is a property of the type you are already
 * looking at, and every other field on this page is edited in place. The panel also says what the
 * hierarchy *does* (a list, a rule and an agent all mean the family when they name the parent), because
 * that is the part a modeller cannot see from the form.
 */
export function ObjectTypeHierarchyPanel({
  objectTypeId,
  canEdit,
  onChanged,
}: {
  objectTypeId: string;
  canEdit: boolean;
  onChanged?: () => void;
}) {
  const { t } = useTranslation('ontology');
  const [family, setFamily] = useState<ObjectTypeFamily | null>(null);
  const [types, setTypes] = useState<ObjectTypeResponse[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchObjectTypeFamily(objectTypeId), fetchObjectTypes({ includeHidden: true })])
      .then(([loaded, list]) => {
        if (cancelled) return;
        setFamily(loaded);
        setSelected(new Set(loaded.parents.map((parent) => parent.id)));
        setTypes(list.items);
      })
      .catch((error: unknown) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [objectTypeId]);

  // A candidate may not be this type or anything under it: the server refuses the cycle anyway, and
  // offering an option that can only fail is a worse form than a short list.
  const candidates = useMemo(() => {
    if (!family) return [];
    const blocked = new Set([family.id, ...family.descendant_ids]);
    const text = query.trim().toLowerCase();
    return types
      .filter((type) => !blocked.has(type.id))
      .filter((type) => (text ? type.name.toLowerCase().includes(text) : true))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [family, query, types]);

  const save = async () => {
    setSaving(true);
    try {
      await setObjectTypeParents(objectTypeId, [...selected]);
      const refreshed = await fetchObjectTypeFamily(objectTypeId);
      setFamily(refreshed);
      toast.success(t('objectTypes.hierarchySaved'));
      onChanged?.();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('objectTypes.hierarchySaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <EntityViewPanel
      title={t('objectTypes.hierarchy')}
      description={t('objectTypes.hierarchyHint')}
      footer={
        canEdit ? (
          <button type="button" className="btn btn-secondary" onClick={() => void save()} disabled={saving}>
            {saving ? t('shared.saving') : t('shared.save')}
          </button>
        ) : undefined
      }
    >
      <div className="ds-entity-view__form">
        <div>
          <p className="ontology-hierarchy__label">{t('objectTypes.parentTypes')}</p>
          <input
            className="ds-control"
            value={query}
            placeholder={t('objectTypes.hierarchySearch')}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('objectTypes.hierarchySearch')}
          />
        </div>
        <CheckList className="ds-entity-view__assign-list">
          {candidates.map((type) => (
            <CheckListItem
              key={type.id}
              checked={selected.has(type.id)}
              onChange={(checked) => {
                setSelected((current) => {
                  const next = new Set(current);
                  if (checked) next.add(type.id);
                  else next.delete(type.id);
                  return next;
                });
              }}
              disabled={!canEdit}
            >
              {type.name}
            </CheckListItem>
          ))}
        </CheckList>

        <div>
          <p className="ontology-hierarchy__label">{t('objectTypes.childTypes')}</p>
          {family && family.children.length > 0 ? (
            <p className="ontology-hierarchy__value">
              {family.children.map((child) => child.name).join(' · ')}
            </p>
          ) : (
            <p className="ontology-hierarchy__value ontology-hierarchy__value--muted">
              {t('objectTypes.noChildTypes')}
            </p>
          )}
        </div>
        {family && family.labels.length > 1 ? (
          <p className="ontology-hierarchy__value ontology-hierarchy__value--muted">
            {t('objectTypes.hierarchyCovers', { count: family.labels.length, labels: family.labels.join(', ') })}
          </p>
        ) : null}
      </div>
    </EntityViewPanel>
  );
}
