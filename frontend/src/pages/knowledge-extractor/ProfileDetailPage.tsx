import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowLeft, Plus } from 'lucide-react';
import { ListPage, Loading, StatusChip, type StatusTone } from '../../styles/design-system';
import { useConfirm } from '../../contexts/ConfirmContext';
import { documentChannelTreeApi } from '../../data/channelsApi';
import { articleChannelTreeApi } from '../../data/articleChannelsApi';
import type { ChannelNode } from '../../data/channelUtils';
import {
  createExtractorRun,
  fetchExtractorProfile,
  fetchExtractorRuns,
  type ExtractorProfile,
  type ExtractorRunSummary,
} from '../../data/knowledgeExtractorApi';
import { ProfileEditorForm } from './ProfileEditor';
import './KnowledgeExtractor.scss';

const STATUS_TONE: Record<string, StatusTone> = {
  queued: 'accent',
  running: 'accent',
  ready: 'ok',
  failed: 'warn',
  applied: 'ok',
  partially_applied: 'warn',
  reverted: 'neutral',
  partially_reverted: 'warn',
};

function findChannelName(nodes: ChannelNode[], id: string): string | undefined {
  for (const node of nodes) {
    if (node.id === id) return node.name;
    const nested = findChannelName(node.children ?? [], id);
    if (nested) return nested;
  }
  return undefined;
}

export function ProfileDetailPage() {
  const { t } = useTranslation('knowledgeExtractor');
  const { profileId } = useParams();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [profile, setProfile] = useState<ExtractorProfile | null>(null);
  const [channelName, setChannelName] = useState<string>('');
  const [runs, setRuns] = useState<ExtractorRunSummary[]>([]);
  const [tab, setTab] = useState<'definition' | 'runs'>('definition');
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);

  const loadRuns = useCallback(async (id: string) => {
    try {
      setRuns(await fetchExtractorRuns(id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('runFailed'));
    }
  }, [t]);

  const load = useCallback(async () => {
    if (!profileId) return;
    setLoading(true);
    try {
      const loaded = await fetchExtractorProfile(profileId);
      setProfile(loaded);
      await loadRuns(profileId);
      try {
        const tree =
          loaded.source_kind === 'document_channel'
            ? await documentChannelTreeApi.fetchAll()
            : await articleChannelTreeApi.fetchAll();
        setChannelName(findChannelName(tree, loaded.source_channel_id) ?? '');
      } catch {
        setChannelName('');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [profileId, loadRuns, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const startRun = async () => {
    if (!profile) return;
    const ok = await confirm({
      title: t('newRun'),
      message: t('runAll'),
      confirmLabel: t('newRun'),
    });
    if (!ok) return;
    setStarting(true);
    try {
      const run = await createExtractorRun(profile.id, { mode: 'all' });
      toast.success(t('runStarted'));
      navigate(`/knowledge-extractor/runs/${run.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('runFailed'));
    } finally {
      setStarting(false);
    }
  };

  const sourceLabel = profile
    ? `${t(profile.source_kind === 'document_channel' ? 'sourceDocumentChannel' : 'sourceArticleChannel')}${
        channelName ? ` · ${channelName}` : ''
      }`
    : '';

  const statusLabel = (status: string) => t(`status_${status}`);

  return (
    <ListPage
      back={
        <Link to="/knowledge-extractor" className="btn btn-secondary">
          <ArrowLeft size={14} aria-hidden />
          {t('backToList')}
        </Link>
      }
      title={profile?.name ?? ''}
      subtitle={sourceLabel}
      actions={
        profile ? (
          <div className="ke-tabs">
            <button
              type="button"
              className="btn btn-secondary"
              aria-pressed={tab === 'definition'}
              onClick={() => setTab('definition')}
            >
              {t('definitionTab')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              aria-pressed={tab === 'runs'}
              onClick={() => {
                setTab('runs');
                void loadRuns(profile.id);
              }}
            >
              {t('runsTab')}
            </button>
          </div>
        ) : null
      }
    >
      {loading || !profile ? (
        <Loading />
      ) : tab === 'definition' ? (
        <ProfileEditorForm
          key={profile.version}
          profile={profile}
          onSaved={(saved) => setProfile(saved)}
        />
      ) : (
        <div className="ke-run-list">
          <div className="ke-form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={starting}
              onClick={() => void startRun()}
            >
              <Plus size={14} aria-hidden />
              {t('newRun')}
            </button>
          </div>
          {runs.length === 0 ? (
            <p className="ke-hint">{t('runListEmpty')}</p>
          ) : (
            runs.map((run) => (
              <Link
                key={run.id}
                to={`/knowledge-extractor/runs/${run.id}`}
                className="ke-run-row"
              >
                <StatusChip tone={STATUS_TONE[run.status] ?? 'neutral'}>
                  {statusLabel(run.status)}
                </StatusChip>
                <span>{new Date(run.created_at).toLocaleString()}</span>
                <span className="ke-run-row__meta">
                  {run.counts
                    ? t('counts', {
                        objects: run.counts.objects ?? 0,
                        links: run.counts.links ?? 0,
                        actions: run.counts.actions ?? 0,
                        issues: run.counts.issues ?? 0,
                      })
                    : null}
                  {run.usage?.total_tokens
                    ? ` · ${t('usage', { tokens: run.usage.total_tokens })}`
                    : null}
                </span>
              </Link>
            ))
          )}
        </div>
      )}
    </ListPage>
  );
}
