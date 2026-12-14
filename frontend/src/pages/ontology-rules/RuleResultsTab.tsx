import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Play } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, Loading } from '../../styles/design-system';
import {
  evaluateOntologyRule,
  fetchRuleMatches,
  previewOntologyRule,
  type EvaluateReport,
  type PreviewChange,
  type RuleMatch,
} from '../../data/ontologyRulesApi';
import { EntityViewHeader, EntityViewPanel } from '../shared/EntityViewShell';
import { useRuleDraft } from './ruleDraft';
import { RuleMatchGraph } from './RuleMatchGraph';
import { toWireCondition } from './conditionForm';
import '../../styles/ontology-admin.scss';
import '../../styles/ontology-rules.scss';


/** How many matched objects the graph draws. More than this is a hairball, and the table below has them all. */
const GRAPH_LIMIT = 16;

/**
 * The rule applied, not described: which objects it selects, what each selection rests on, and the two ways to act
 * on it — evaluate it here, or carry the same filter into Object Explorer.
 *
 * The graph is the point of this tab. A table of ids answers "how many"; the shape answers "what kind of thing does
 * this rule pick", which is the question before trusting a rule with a property name.
 */
export function RuleResultsTab() {
  const { t } = useTranslation('ontologyRules');
  const { rule, draft } = useRuleDraft();
  const [matches, setMatches] = useState<RuleMatch | null>(null);
  const [report, setReport] = useState<EvaluateReport | null>(null);
  const [preview, setPreview] = useState<PreviewChange | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const loadMatches = useCallback(async () => {
    if (!rule) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setMatches(await fetchRuleMatches(rule.id));
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('results.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [rule, t]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const run = async () => {
    if (!rule) return;
    setRunning(true);
    try {
      setReport(await evaluateOntologyRule(rule.id));
      await loadMatches();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('results.runFailed'));
    } finally {
      setRunning(false);
    }
  };

  const runPreview = async () => {
    if (!rule) return;
    setPreviewing(true);
    try {
      setPreview(await previewOntologyRule(rule.id, toWireCondition(draft.condition)));
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('results.runFailed'));
    } finally {
      setPreviewing(false);
    }
  };

  // A rule can select hundreds of objects; the graph answers "what shape", not "how many" — the count is above it.
  if (!rule) {
    return (
      <>
        <EntityViewHeader title={t('tabs.results')} subtitle={t('results.subtitle')} />
        <EntityViewPanel>
          <EmptyState title={t('results.neverRun')} />
        </EntityViewPanel>
      </>
    );
  }

  const matched = report?.matched ?? rule.hit_count ?? matches?.objects.length ?? 0;
  // One outcome is a flag, so the Explorer can filter on that very value. Several outcomes are a classification: the
  // useful question there is "which objects carry this property at all", which is `is_not_null`.
  const multiBand = Boolean(rule.outcomes && rule.outcomes.length > 1);
  const singleValue = rule.outcomes && rule.outcomes.length === 1 ? rule.outcomes[0].value : null;
  const explorerFilter =
    rule.product === 'derive_property' && rule.target_property
      ? singleValue
        ? `${rule.target_property}:eq:${singleValue}`
        : `${rule.target_property}:is_not_null`
      : null;
  const explorerHref = explorerFilter
    ? `/object-explorer/explorations/${rule.scope_type_id}?f=${encodeURIComponent(explorerFilter)}`
    : null;

  return (
    <>
      <EntityViewHeader
        title={t('tabs.results')}
        subtitle={t('results.subtitle')}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void runPreview()}
              disabled={previewing}
            >
              <Play size={16} aria-hidden />
              {previewing ? t('results.previewing') : t('results.preview')}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={running}>
              <Play size={16} aria-hidden />
              {running ? t('results.running') : t('results.run')}
            </button>
          </>
        }
      />

      <EntityViewPanel title={t('results.matched')}>
        {loading ? (
          <Loading label={t('results.loadFailed')} />
        ) : (
          <>
            <div className="rule-metrics">
              <div>
                <span className="rule-metrics__label">{t('results.matched')}</span>
                <span className="rule-metrics__value">{matched}</span>
              </div>
              {report ? (
                <div>
                  <span className="rule-metrics__label">{t('results.cleared')}</span>
                  <span className="rule-metrics__value">{report.cleared}</span>
                </div>
              ) : null}
            </div>
            <p className="rule-form__hint">
              {rule.last_run_at
                ? `${t('results.lastRun')}: ${new Date(rule.last_run_at).toLocaleString()}`
                : t('results.neverRun')}
            </p>
            {preview ? (
              <p className="rule-form__hint">
                {t('results.previewLine', {
                  before: preview.matched_now,
                  after: preview.matched_after,
                  entering: preview.entering.length,
                  leaving: preview.leaving.length,
                })}
              </p>
            ) : null}
          </>
        )}
      </EntityViewPanel>

      <EntityViewPanel
        title={t('results.graph')}
        description={t('results.graphHint')}
      >
        {matches && matches.objects.length > 0 ? (
          <>
            {matches.objects.length > GRAPH_LIMIT ? (
              <p className="rule-form__hint">
                {t('results.graphLimited', { shown: GRAPH_LIMIT, total: matches.objects.length })}
              </p>
            ) : null}
            <RuleMatchGraph matches={matches} limit={GRAPH_LIMIT} />
          </>
        ) : (
          <p className="rule-form__hint">{t('results.noHits')}</p>
        )}
      </EntityViewPanel>

      {matches && matches.objects.length > 0 ? (
        <EntityViewPanel title={t('results.objects')} description={t('results.objectsHint')}>
          <div className="ds-table-wrap ds-table-wrap--flush">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('results.object')}</th>
                  {multiBand ? <th>{t('overview.outcome')}</th> : null}
                  <th>{t('results.evidence')}</th>
                </tr>
              </thead>
              <tbody>
                {matches.objects.slice(0, 50).map((object) => (
                  <tr key={object.id}>
                    <td className="ds-table-primary">{object.display || object.id}</td>
                    {multiBand ? <td className="ds-table-muted">{object.value}</td> : null}
                    <td className="ds-table-muted">
                      {[
                        ...object.fields.map((field) => `${field.name} = ${field.value ?? '—'}`),
                        ...object.from.map((evidence) => `${evidence.via} → ${evidence.id}`),
                      ].join(' · ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </EntityViewPanel>
      ) : null}

      {explorerHref ? (
        <EntityViewPanel title={t('results.apply.title')} description={t('results.apply.hint')}>
          <div className="rule-apply">
            <Link to={explorerHref} className="btn btn-secondary">
              <ExternalLink size={16} aria-hidden />
              {t('results.apply.openInExplorer', {
                filter: explorerFilter ?? '',
              })}
            </Link>
            <p className="rule-form__hint">
              {t('results.apply.byHand', {
                type: matches?.type.name ?? rule.scope_type_name ?? rule.scope_type_id,
                filter: explorerFilter ?? '',
              })}
            </p>
            <p className="rule-form__hint">{t('results.apply.agentNote')}</p>
          </div>
        </EntityViewPanel>
      ) : (
        <EntityViewPanel title={t('results.apply.title')} description={t('results.apply.filterHint')}>
          <p className="rule-form__hint">{t('results.apply.agentNote')}</p>
        </EntityViewPanel>
      )}
    </>
  );
}
