import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Plus } from 'lucide-react';
import { ListPage, Loading, StatusChip, type StatusTone } from '../../styles/design-system';
import { useConfirm } from '../../contexts/ConfirmContext';
import { fetchObjectTypes, fetchLinkTypes } from '../../data/ontologyApi';
import { fetchOntologyActionTypes } from '../../data/ontologyActionsApi';
import type { ObjectTypeResponse, LinkTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import {
  applyExtractorRun,
  fetchExtractorCandidates,
  fetchExtractorRun,
  revertExtractorRun,
  type ExtractorCandidate,
  type ExtractorRun,
} from '../../data/knowledgeExtractorApi';
import { CandidateReviewDetail } from './CandidateReviewDetail';
import { ManualCandidateDialog } from './ManualCandidateDialog';
import './KnowledgeExtractor.scss';

const RUN_STATUS_TONE: Record<string, StatusTone> = {
  queued: 'accent',
  running: 'accent',
  ready: 'ok',
  failed: 'warn',
  applied: 'ok',
  partially_applied: 'warn',
  reverted: 'neutral',
  partially_reverted: 'warn',
};

const CANDIDATE_STATUS_TONE: Record<string, StatusTone> = {
  pending: 'neutral',
  accepted: 'ok',
  rejected: 'warn',
  applied: 'ok',
  reverted: 'neutral',
};

export function RunReviewPage() {
  const { t } = useTranslation('knowledgeExtractor');
  const { runId } = useParams();
  const confirm = useConfirm();
  const [run, setRun] = useState<ExtractorRun | null>(null);
  const [candidates, setCandidates] = useState<ExtractorCandidate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [objectCandidates, setObjectCandidates] = useState<ExtractorCandidate[]>([]);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeResponse[]>([]);
  const [actionTypes, setActionTypes] = useState<OntologyActionTypeResponse[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const [ot, lt, at] = await Promise.all([
          fetchObjectTypes({ includeHidden: true }),
          fetchLinkTypes(),
          fetchOntologyActionTypes(),
        ]);
        setObjectTypes(ot.items);
        setLinkTypes(lt.items);
        setActionTypes(at);
      } catch {
        /* type names fall back to ids */
      }
    })();
  }, []);

  const loadCandidates = useCallback(async () => {
    if (!runId) return;
    try {
      const page = await fetchExtractorCandidates(runId, {
        status: statusFilter || undefined,
        kind: kindFilter || undefined,
        has_issue: issuesOnly ? true : undefined,
      });
      setCandidates(page.items);
      const objects = await fetchExtractorCandidates(runId, { kind: 'object', limit: 200 });
      setObjectCandidates(objects.items);
      setSelectedId((current) =>
        current && page.items.some((item) => item.id === current)
          ? current
          : (page.items[0]?.id ?? null),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('loadRunFailed'));
    }
  }, [runId, statusFilter, kindFilter, issuesOnly, t]);

  const loadRun = useCallback(async () => {
    if (!runId) return;
    try {
      setRun(await fetchExtractorRun(runId));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('loadRunFailed'));
    }
  }, [runId, t]);

  const refresh = useCallback(async () => {
    await loadRun();
    await loadCandidates();
  }, [loadRun, loadCandidates]);

  useEffect(() => {
    setLoading(true);
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  const selected = useMemo(
    () => candidates.find((item) => item.id === selectedId) ?? null,
    [candidates, selectedId],
  );

  const candidateLabel = (candidate: ExtractorCandidate): string => {
    if (candidate.kind === 'object') {
      return objectTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
    }
    if (candidate.kind === 'link') {
      return linkTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
    }
    return (
      actionTypes.find((item) => item.id === candidate.type_id)?.display_name ?? candidate.type_id
    );
  };

  const handleApply = async () => {
    if (!run) return;
    const ok = await confirm({
      title: t('apply'),
      message: t('applyConfirm'),
      confirmLabel: t('apply'),
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await applyExtractorRun(run.id);
      toast.success(t('applyDone', { applied: result.applied.length, failed: result.failed.length }));
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevert = async () => {
    if (!run) return;
    const ok = await confirm({
      title: t('revert'),
      message: t('revertConfirm'),
      confirmLabel: t('revert'),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await revertExtractorRun(run.id);
      toast.success(t('revertDone', { reverted: result.reverted.length }));
      if (result.skipped.length > 0) {
        toast.message(t('skippedCount', { count: result.skipped.length }));
      }
      if (result.not_revertible.length > 0) {
        toast.message(t('notRevertibleCount', { count: result.not_revertible.length }));
      }
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const canApply = run && ['ready', 'partially_applied'].includes(run.status);
  const canRevert = run && ['applied', 'partially_applied'].includes(run.status);

  return (
    <ListPage
      back={
        <Link
          to={
            run?.profile_id
              ? `/knowledge-extractor/profiles/${run.profile_id}`
              : '/knowledge-extractor'
          }
          className="btn btn-secondary"
        >
          <ArrowLeft size={14} aria-hidden />
          {t('backToList')}
        </Link>
      }
      title={run ? `${run.profile_name} · ${t('runDetail')}` : t('runDetail')}
      subtitle={
        run
          ? `${new Date(run.created_at).toLocaleString()}`
          : undefined
      }
      actions={
        run ? (
          <div className="ke-review-actions">
            {run.status === 'ready' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setShowManual(true)}
              >
                <Plus size={14} aria-hidden />
                {t('addCandidate')}
              </button>
            ) : null}
            {canApply ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void handleApply()}
              >
                {t('apply')}
              </button>
            ) : null}
            {canRevert ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void handleRevert()}
              >
                {t('revert')}
              </button>
            ) : null}
          </div>
        ) : null
      }
    >
      {loading || !run ? (
        <Loading />
      ) : (
        <>
          <div className="ke-review-header">
            <div className="ke-review-header__meta">
              <StatusChip tone={RUN_STATUS_TONE[run.status] ?? 'neutral'}>
                {t(`status_${run.status}`, { defaultValue: run.status })}
              </StatusChip>
              {run.counts ? (
                <span>
                  {t('counts', {
                    objects: run.counts.objects ?? 0,
                    links: run.counts.links ?? 0,
                    actions: run.counts.actions ?? 0,
                    issues: run.counts.issues ?? 0,
                  })}
                </span>
              ) : null}
              {run.usage?.total_tokens ? (
                <span>{t('usage', { tokens: run.usage.total_tokens })}</span>
              ) : null}
            </div>
          </div>
          {run.error ? <p className="ke-check-line--fail">{run.error}</p> : null}

          <div className="ke-review-actions">
            <select
              className="ds-control"
              aria-label={t('status')}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">{t('filterAll')}</option>
              <option value="pending">{t('filterPending')}</option>
              <option value="accepted">{t('filterAccepted')}</option>
              <option value="rejected">{t('filterRejected')}</option>
              <option value="applied">{t('filterApplied')}</option>
            </select>
            <select
              className="ds-control"
              aria-label={t('kindObject')}
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
            >
              <option value="">{t('filterAll')}</option>
              <option value="object">{t('kindObject')}</option>
              <option value="link">{t('kindLink')}</option>
              <option value="action">{t('kindAction')}</option>
            </select>
            <label className="ke-check">
              <input
                type="checkbox"
                className="ds-checkbox"
                checked={issuesOnly}
                onChange={(e) => setIssuesOnly(e.target.checked)}
              />
              {t('filterIssues')}
            </label>
          </div>

          <div className="ke-review">
            <div className="ke-review-list">
              {candidates.length === 0 ? (
                <p className="ke-hint">{t('candidateEmpty')}</p>
              ) : (
                candidates.map((candidate) => {
                  const issueCount = candidate.checks.filter((check) => !check.ok).length;
                  return (
                    <button
                      key={candidate.id}
                      type="button"
                      className="ke-candidate-row"
                      aria-current={candidate.id === selectedId}
                      onClick={() => setSelectedId(candidate.id)}
                    >
                      <span className="ke-candidate-row__title">
                        {candidateLabel(candidate)}
                      </span>
                      <span className="ke-candidate-row__meta">
                        {t(`kind${candidate.kind.charAt(0).toUpperCase()}${candidate.kind.slice(1)}`)}
                        {' · '}
                        {t(`status_${candidate.status}`, { defaultValue: candidate.status })}
                        {issueCount > 0
                          ? ` · ${t('issues')} ${issueCount}`
                          : ''}
                      </span>
                      <StatusChip
                        tone={CANDIDATE_STATUS_TONE[candidate.status] ?? 'neutral'}
                      >
                        {t(`status_${candidate.status}`, { defaultValue: candidate.status })}
                      </StatusChip>
                    </button>
                  );
                })
              )}
            </div>
            {selected ? (
              <CandidateReviewDetail
                candidate={selected}
                run={run}
                objectTypes={objectTypes}
                linkTypes={linkTypes}
                actionTypes={actionTypes}
                objectCandidates={objectCandidates}
                onUpdated={() => void refresh()}
              />
            ) : null}
          </div>
          <ManualCandidateDialog
            open={showManual}
            run={run}
            objectTypes={objectTypes}
            linkTypes={linkTypes}
            actionTypes={actionTypes}
            onClose={() => setShowManual(false)}
            onCreated={() => void refresh()}
          />
        </>
      )}
    </ListPage>
  );
}
