import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Plus, ScanText } from 'lucide-react';
import { fetchExtractorProfiles, type ExtractorProfile } from '../../data/knowledgeExtractorApi';
import { EmptyState, Loading, ListPage, StatusChip } from '../../styles/design-system';
import './KnowledgeExtractor.scss';

export function KnowledgeExtractorPage() {
  const { t } = useTranslation('knowledgeExtractor');
  const [profiles, setProfiles] = useState<ExtractorProfile[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setProfiles(await fetchExtractorProfiles());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const sourceLabel = (profile: ExtractorProfile) =>
    profile.source_kind === 'document_channel'
      ? t('sourceDocumentChannel')
      : t('sourceArticleChannel');

  return (
    <ListPage
      title={t('title')}
      subtitle={t('subtitle')}
      actions={
        <Link className="btn btn-primary" to="/knowledge-extractor/profiles/new">
          <Plus size={14} aria-hidden />
          {t('newProfile')}
        </Link>
      }
    >
      {loading ? (
        <Loading />
      ) : profiles.length === 0 ? (
        <EmptyState
          icon={<ScanText size={48} strokeWidth={1} />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
          action={
            <Link className="btn btn-primary" to="/knowledge-extractor/profiles/new">
              <Plus size={14} aria-hidden />
              {t('newProfile')}
            </Link>
          }
        />
      ) : (
        <div className="ds-resource-list-grid">
          {profiles.map((profile) => (
            <Link
              key={profile.id}
              to={`/knowledge-extractor/profiles/${profile.id}`}
              className="ds-resource-list-card"
            >
              <div className="ds-resource-list-card-top">
                <div className="ds-resource-list-icon">
                  <ScanText size={28} strokeWidth={1.5} />
                </div>
              </div>
              <h3>{profile.name}</h3>
              <p className="ds-resource-list-desc">{profile.description}</p>
              <div className="ds-resource-list-meta">
                <StatusChip tone="neutral">{sourceLabel(profile)}</StatusChip>
                <span>
                  {t('version')} {profile.version}
                </span>
                {profile.latest_run ? (
                  <StatusChip
                    tone={
                      profile.latest_run.status === 'applied'
                        ? 'ok'
                        : profile.latest_run.status === 'failed'
                          ? 'warn'
                          : 'neutral'
                    }
                  >
                    {profile.latest_run.status}
                  </StatusChip>
                ) : (
                  <span>{t('neverRun')}</span>
                )}
                {profile.pending_count > 0 ? (
                  <span>
                    {t('pending')} {profile.pending_count}
                  </span>
                ) : null}
                {profile.issue_count > 0 ? (
                  <span>
                    {t('issues')} {profile.issue_count}
                  </span>
                ) : null}
              </div>
            </Link>
          ))}
        </div>
      )}
    </ListPage>
  );
}
