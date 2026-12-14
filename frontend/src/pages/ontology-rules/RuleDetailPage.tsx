import { useCallback, useEffect, useMemo, useState } from 'react';
import { Outlet, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { fetchLinkTypes, fetchObjectTypes, type ObjectTypeResponse } from '../../data/ontologyApi';
import {
  createOntologyRule,
  deleteOntologyRule,
  fetchOntologyRule,
  updateOntologyRule,
  type OntologyRule,
} from '../../data/ontologyRulesApi';
import { useConfirm } from '../../contexts/ConfirmContext';
import {
  EntityViewHeader,
  EntityViewLoading,
  EntityViewPanel,
  EntityViewShell,
} from '../shared/EntityViewShell';
import { ConditionBuilder } from './ConditionBuilder';
import { fromWireCondition, toWireCondition } from './conditionForm';
import { DraftContext, useRuleDraft, type DraftContextValue, type RuleDraft } from './ruleDraft';
import '../../styles/ontology-admin.scss';
import '../../styles/ontology-rules.scss';

const EMPTY_DRAFT: RuleDraft = {
  product: 'derive_property',
  name: '',
  description: '',
  scopeTypeId: '',
  targetProperty: '',
  outcomes: [{ value: '', condition: { match: 'all', conditions: [{ kind: 'field', field: '', op: '=', value: '' }] } }],
  condition: { match: 'all', conditions: [{ kind: 'field', field: '', op: '=', value: '' }] },
};

export function RuleDetailPage() {
  const { t } = useTranslation('ontologyRules');
  const { ruleId } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const isNew = ruleId === 'new';

  const [rule, setRule] = useState<OntologyRule | null>(null);
  const [draft, setDraftState] = useState<RuleDraft>(EMPTY_DRAFT);
  const [types, setTypes] = useState<ObjectTypeResponse[]>([]);
  const [fieldOptions, setFieldOptions] = useState<string[]>([]);
  const [linkOptions, setLinkOptions] = useState<string[]>([]);
  const [transitiveOptions, setTransitiveOptions] = useState<string[]>([]);
  const [linkFields, setLinkFields] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void fetchObjectTypes({ includeHidden: true })
      .then((response) => setTypes(response.items))
      .catch(() => setTypes([]));
  }, []);

  useEffect(() => {
    if (isNew || !ruleId) return;
    let cancelled = false;
    void fetchOntologyRule(ruleId)
      .then((loaded) => {
        if (cancelled) return;
        setRule(loaded);
        setDraftState({
          product: loaded.product === 'filter' ? 'filter' : 'derive_property',
          name: loaded.name,
          description: loaded.description,
          scopeTypeId: loaded.scope_type_id,
          targetProperty: loaded.target_property ?? '',
          outcomes:
            loaded.outcomes && loaded.outcomes.length > 0
              ? loaded.outcomes.map((outcome) => ({
                  value: outcome.value,
                  condition: fromWireCondition(outcome.when),
                }))
              : [{ value: '', condition: fromWireCondition(null) }],
          condition: fromWireCondition(loaded.condition),
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) toast.error(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isNew, ruleId]);

  // The property and link pickers follow the chosen type: the server refuses a name it does not know,
  // and offering one that would be refused is a worse form than a short list.
  useEffect(() => {
    const scope = draft.scopeTypeId;
    if (!scope) {
      setFieldOptions([]);
      setLinkOptions([]);
      return;
    }
    const type = types.find((candidate) => candidate.id === scope);
    setFieldOptions((type?.properties ?? []).map((prop) => prop.name).filter(Boolean));
    let cancelled = false;
    void fetchLinkTypes()
      .then((response) => {
        if (cancelled) return;
        const outbound = response.items.filter((link) => link.source_object_type_id === scope);
        const targetIds = new Set(outbound.map((link) => link.target_object_type_id));
        // A chain's second link starts at the first link's target, so those are offered too — the server checks
        // that the pair actually connects.
        const secondHop = response.items.filter(
          (link) =>
            link.source_object_type_id !== scope && targetIds.has(link.source_object_type_id),
        );
        const names = [...outbound, ...secondHop].map((link) => link.name);
        setLinkOptions([...new Set(names)]);
        setTransitiveOptions(
          response.items.filter((link) => link.is_transitive).map((link) => link.name),
        );
        // A hop's filter names properties of the type that hop reaches, so resolve them per link.
        const byId = new Map(types.map((type) => [type.id, type]));
        const fieldsByLink: Record<string, string[]> = {};
        for (const link of [...outbound, ...secondHop]) {
          const target = byId.get(link.target_object_type_id);
          fieldsByLink[link.name] = (target?.properties ?? []).map((prop) => prop.name).filter(Boolean);
        }
        setLinkFields(fieldsByLink);
      })
      .catch(() => {
        if (!cancelled) {
          setLinkOptions([]);
          setTransitiveOptions([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [draft.scopeTypeId, types]);

  const setDraft = useCallback((patch: Partial<RuleDraft>) => {
    setDraftState((current) => ({ ...current, ...patch }));
  }, []);

  const onSave = useCallback(async () => {
    setSaving(true);
    try {
      const body = {
        name: draft.name.trim(),
        description: draft.description,
        scope_type_id: draft.scopeTypeId,
        condition: draft.product === 'derive_property' ? null : toWireCondition(draft.condition),
        product: draft.product,
        target_property: draft.product === 'derive_property' ? draft.targetProperty.trim() || null : null,
        outcomes:
          draft.product === 'derive_property'
            ? draft.outcomes.map((outcome) => ({
                value: outcome.value,
                when: toWireCondition(outcome.condition),
              }))
            : null,
      };
      if (rule) {
        const updated = await updateOntologyRule(rule.id, body);
        setRule(updated);
        toast.success(t('overview.saved'));
      } else {
        const created = await createOntologyRule(body);
        toast.success(t('overview.saved'));
        navigate(`/ontology-rules/${created.id}`);
      }
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('overview.saveFailed'));
    } finally {
      setSaving(false);
    }
  }, [draft, navigate, rule, t]);

  const onDelete = useCallback(async () => {
    if (!rule) return;
    const ok = await confirm({ title: t('danger.delete'), message: t('danger.deleteBody'), danger: true });
    if (!ok) return;
    try {
      await deleteOntologyRule(rule.id);
      navigate('/ontology-rules');
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [confirm, navigate, rule, t]);

  const value = useMemo<DraftContextValue>(
    () => ({
      rule,
      draft,
      setDraft,
      types,
      fieldOptions,
      linkOptions,
      transitiveOptions,
      linkFields,
      saving,
      onSave,
      onDelete,
    }),
    [
      draft,
      fieldOptions,
      linkOptions,
      transitiveOptions,
      linkFields,
      onDelete,
      onSave,
      rule,
      saving,
      setDraft,
      types,
    ],
  );

  if (loading) {
    return <EntityViewLoading label={t('title')} />;
  }

  return (
    <DraftContext.Provider value={value}>
      <EntityViewShell
        backTo="/ontology-rules"
        backLabel={t('title')}
        title={draft.name || t('newRule')}
        meta={rule ? `${t('list.version')} ${rule.version}` : undefined}
        navItems={
          rule
            ? [
                { to: `/ontology-rules/${rule.id}`, label: t('tabs.overview'), end: true },
                { to: `/ontology-rules/${rule.id}/results`, label: t('tabs.results') },
              ]
            : []
        }
      >
        <Outlet />
      </EntityViewShell>
    </DraftContext.Provider>
  );
}

export function RuleOverviewTab() {
  const { t } = useTranslation('ontologyRules');
  const {
    rule,
    draft,
    setDraft,
    types,
    fieldOptions,
    linkOptions,
    transitiveOptions,
    linkFields,
    saving,
    onSave,
    onDelete,
  } = useRuleDraft();

  return (
    <>
      <EntityViewHeader
        title={t('tabs.overview')}
        subtitle={t('overview.subtitle')}
        actions={
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onSave()}
              disabled={saving || !draft.name.trim() || !draft.scopeTypeId}
            >
              <Save size={16} aria-hidden />
              {saving ? t('overview.saving') : t('overview.save')}
            </button>
          </>
        }
      />

      <EntityViewPanel>
        <div className="rule-form">
          <label className="rule-form__field">
            <span>{t('overview.name')}</span>
            <input
              className="ds-control"
              value={draft.name}
              onChange={(event) => setDraft({ name: event.target.value })}
            />
          </label>
          <label className="rule-form__field">
            <span>{t('overview.description')}</span>
            <textarea
              className="ds-control"
              rows={2}
              value={draft.description}
              onChange={(event) => setDraft({ description: event.target.value })}
            />
          </label>
          <label className="rule-form__field">
            <span>{t('overview.scope')}</span>
            <select
              className="ds-control"
              value={draft.scopeTypeId}
              onChange={(event) => setDraft({ scopeTypeId: event.target.value })}
              disabled={Boolean(rule)}
            >
              <option value="">—</option>
              {types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </select>
            <small className="rule-form__hint">{t('overview.scopeHint')}</small>
          </label>
          <label className="rule-form__field">
            <span>{t('overview.product')}</span>
            <select
              className="ds-control"
              value={draft.product}
              onChange={(event) =>
                setDraft({ product: event.target.value as RuleDraft['product'] })
              }
            >
              <option value="derive_property">{t('product.derive_property')}</option>
              <option value="filter">{t('product.filter')}</option>
            </select>
            <small className="rule-form__hint">{t('overview.productHint')}</small>
          </label>
          {draft.product === 'derive_property' ? (
            <>
              <label className="rule-form__field">
                <span>{t('overview.targetProperty')}</span>
                <input
                  className="ds-control"
                  value={draft.targetProperty}
                  onChange={(event) => setDraft({ targetProperty: event.target.value })}
                />
              </label>

            </>
          ) : null}
        </div>
      </EntityViewPanel>

      {draft.product === 'derive_property' ? (
        <EntityViewPanel
          title={t('overview.outcomes')}
          description={t('overview.outcomesHint')}
          actions={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setDraft({
                  outcomes: [
                    ...draft.outcomes,
                    {
                      value: '',
                      condition: { match: 'all', conditions: [{ kind: 'field', field: '', op: '=', value: '' }] },
                    },
                  ],
                })
              }
            >
              <Plus size={16} aria-hidden />
              {t('overview.addOutcome')}
            </button>
          }
        >
          <div className="rule-outcomes">
            {draft.outcomes.map((outcome, index) => (
              <div className="rule-outcomes__outcome" key={index}>
                <div className="rule-outcomes__head">
                  <span className="rule-outcomes__index">{index + 1}</span>
                  <label className="rule-outcomes__label" htmlFor={`rule-outcome-value-${index}`}>
                    {t('overview.valueLabel')}
                  </label>
                  <input
                    id={`rule-outcome-value-${index}`}
                    className="ds-control rule-outcomes__value"
                    value={outcome.value}
                    placeholder={t('overview.outcomeValue')}
                    onChange={(event) =>
                      setDraft({
                        outcomes: draft.outcomes.map((entry, i) =>
                          i === index ? { ...entry, value: event.target.value } : entry,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setDraft({ outcomes: draft.outcomes.filter((_, i) => i !== index) })}
                    disabled={draft.outcomes.length <= 1}
                    aria-label={t('overview.removeOutcome')}
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
                <ConditionBuilder
                  value={outcome.condition}
                  onChange={(condition) =>
                    setDraft({
                      outcomes: draft.outcomes.map((entry, i) => (i === index ? { ...entry, condition } : entry)),
                    })
                  }
                  fieldOptions={fieldOptions}
                  linkOptions={linkOptions}
                  transitiveOptions={transitiveOptions}
                  linkFields={linkFields}
                />
              </div>
            ))}
          </div>
        </EntityViewPanel>
      ) : (
        <EntityViewPanel title={t('overview.condition')} description={t('overview.conditionHint')}>
          <ConditionBuilder
            value={draft.condition}
            onChange={(condition) => setDraft({ condition })}
            fieldOptions={fieldOptions}
            linkOptions={linkOptions}
            transitiveOptions={transitiveOptions}
            linkFields={linkFields}
          />
        </EntityViewPanel>
      )}

      <EntityViewPanel title={t('applications.title')}>
        <ul className="rule-applications">
          <li>
            {draft.product === 'derive_property'
              ? t('applications.explorer', { property: draft.targetProperty || t('overview.targetProperty') })
              : t('applications.explorerFilter')}
          </li>
          <li>
            {draft.product === 'derive_property'
              ? t('applications.agent')
              : t('applications.agentFilter')}
          </li>
          <li>{t('applications.results')}</li>
        </ul>
      </EntityViewPanel>

      <div className="ds-ontology-danger-zone">
        <h2>{t('danger.title')}</h2>
        <p className="page-subtitle">{t('danger.body')}</p>
        <button type="button" className="btn btn-danger" onClick={() => void onDelete()}>
          <Trash2 size={16} aria-hidden />
          {t('danger.delete')}
        </button>
      </div>

    </>
  );
}
