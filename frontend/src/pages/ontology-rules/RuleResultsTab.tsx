import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, Loading } from '../../styles/design-system';
import {
  evaluateOntologyRule,
  type EvaluateReport,
  type PreviewChange,
} from '../../data/ontologyRulesApi';
import { EntityViewHeader, EntityViewPanel } from '../shared/EntityViewShell';
import { useRuleDraft } from './ruleDraft';
import { previewOntologyRule } from '../../data/ontologyRulesApi';
import { toWireCondition } from './conditionForm';
import '../../styles/ontology-admin.scss';
import '../../styles/ontology-rules.scss';

export function RuleResultsTab() {
  const { t } = useTranslation('ontologyRules');
  const { rule, draft } = useRuleDraft();
  const [report, setReport] = useState<EvaluateReport | null>(null);
  const [preview, setPreview] = useState<PreviewChange | null>(null);
  const [running, setRunning] = useState(false);
  const [previewing, setPreviewing] = useState(false);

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

  const run = async () => {
    setRunning(true);
    try {
      setReport(await evaluateOntologyRule(rule.id));
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('results.runFailed'));
    } finally {
      setRunning(false);
    }
  };

  // Preview answers "what would this edit change?" before the edit is saved — the one thing a stored
  // rule cannot show you, because a rule only knows the condition it currently has.
  const runPreview = async () => {
    setPreviewing(true);
    try {
      setPreview(await previewOntologyRule(rule.id, toWireCondition(draft.condition)));
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('results.runFailed'));
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <>
      <EntityViewHeader
        title={t('tabs.results')}
        subtitle={t('results.subtitle')}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void runPreview()} disabled={previewing}>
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

      <EntityViewPanel title={report ? t('results.matched') : t('results.lastEvaluation')}>
        {running ? (
          <Loading label={t('results.running')} />
        ) : report ? (
          report.skipped ? (
            <p className="rule-form__hint">{t('results.skipped')}</p>
          ) : (
            <div className="rule-metrics">
              <div>
                <span className="rule-metrics__label">{t('results.matched')}</span>
                <span className="rule-metrics__value">{report.matched}</span>
              </div>
              <div>
                <span className="rule-metrics__label">{t('results.cleared')}</span>
                <span className="rule-metrics__value">{report.cleared}</span>
              </div>
            </div>
          )
        ) : rule.hit_count === null ? (
          <p className="rule-form__hint">{t('results.neverRun')}</p>
        ) : (
          <>
            <div className="rule-metrics">
              <div>
                <span className="rule-metrics__label">{t('results.matched')}</span>
                <span className="rule-metrics__value">{rule.hit_count}</span>
              </div>
            </div>
            {rule.last_run_at ? (
              <p className="rule-form__hint">
                {t('results.lastRun')}: {new Date(rule.last_run_at).toLocaleString()}
              </p>
            ) : null}
            <p className="rule-form__hint">{t('results.hitsAfterRun')}</p>
          </>
        )}
      </EntityViewPanel>

      {report && report.hits.length > 0 ? (
        <EntityViewPanel title={t('results.hits')}>
          <div className="ds-table-wrap ds-table-wrap--flush">
            <table className="ds-table">
              <thead>
                <tr>
                  <th>{t('results.hits')}</th>
                  <th>{t('results.evidence')}</th>
                </tr>
              </thead>
              <tbody>
                {report.hits.slice(0, 50).map((hit) => (
                  <tr key={hit.object_id}>
                    <td className="ds-table-primary">{hit.object_id}</td>
                    <td className="ds-table-muted">{hit.from_ids.join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </EntityViewPanel>
      ) : null}

      {preview ? (
        <EntityViewPanel title={t('results.preview')} description={t('results.previewHint')}>
          <p className="rule-form__hint">
            {t('results.matched')}: {preview.matched_now} → {preview.matched_after}
          </p>
          <p className="rule-form__hint">
            +{preview.entering.length} / −{preview.leaving.length}
          </p>
        </EntityViewPanel>
      ) : null}
    </>
  );
}
