import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Server, Settings } from 'lucide-react';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useAuth } from '../../contexts/AuthContext';
import { PERM_ONTOLOGY_WRITE } from '../../config/permissions';
import {
  deleteChamberApp,
  listChamberApps,
  updateChamberApp,
  type ChamberAppResponse,
  type ChamberBindings,
} from '../../data/chamberApi';
import { ModuleServiceBindingEditor } from './ModuleServiceBindingEditor';
import '../../styles/settings-page.scss';
import { Loading } from "../../styles/design-system";

type SettingsTab = 'general' | 'service';

const TABS: SettingsTab[] = ['general', 'service'];

function parseTab(raw: string | null): SettingsTab {
  if (raw && (TABS as string[]).includes(raw)) return raw as SettingsTab;
  return 'general';
}

export function ChamberSettingsPage() {
  const { appId = '' } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation('chamber');
  const confirm = useConfirm();
  const { hasPermission } = useAuth();
  // The page is a plain route, so a reader can land here by URL. Say why nothing is editable instead of
  // letting them type a change and meet a 403 on Save.
  const canWrite = hasPermission(PERM_ONTOLOGY_WRITE);
  const [app, setApp] = useState<ChamberAppResponse | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [serviceSaving, setServiceSaving] = useState(false);
  const [serviceSavedFlash, setServiceSavedFlash] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tab = parseTab(searchParams.get('tab'));

  const setTab = useCallback(
    (next: SettingsTab) => {
      setSearchParams(next === 'general' ? {} : { tab: next }, { replace: true });
      setError(null);
      setSaved(false);
    },
    [setSearchParams],
  );

  useEffect(() => {
    const raw = searchParams.get('tab');
    if (raw && !(TABS as string[]).includes(raw)) {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const reload = useCallback(async () => {
    try {
      const rows = await listChamberApps();
      const row = rows.find((a) => a.id === appId);
      if (!row) throw new Error('App not found');
      setApp(row);
      setName(row.name);
      setDescription(row.description || '');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [appId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    void updateChamberApp(appId, { name: name.trim() || undefined, description: description.trim() || null })
      .then(() => setSaved(true))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setSaving(false));
  };

  const saveService = (k8s: NonNullable<ChamberBindings['k8s']>) => {
    setServiceSaving(true);
    setError(null);
    void updateChamberApp(appId, { bindings: { k8s } })
      .then((updated) => {
        setApp((prev) =>
          prev
            ? {
                ...prev,
                bindings: updated.bindings,
                bindings_stale: updated.bindings_stale,
                missing_bindings: updated.missing_bindings,
              }
            : prev,
        );
        setServiceSavedFlash(true);
        window.setTimeout(() => setServiceSavedFlash(false), 2000);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setServiceSaving(false));
  };

  const doDelete = async () => {
    const ok = await confirm({
      title: t('delete'),
      message: t('confirmDelete'),
      confirmLabel: t('delete'),
      cancelLabel: t('cancel'),
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteChamberApp(appId);
      navigate('/chamber', { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setDeleting(false);
    }
  };

  if (!app) return <Loading label={t('loading')} page />;

  const tabs: { id: SettingsTab; label: string; icon: typeof Settings }[] = [
    { id: 'general', label: t('tabGeneral'), icon: Settings },
    { id: 'service', label: t('tabService'), icon: Server },
  ];

  return (
    <div className="settings-page">
      <Link to="/chamber" className="settings-page-back">
        <ArrowLeft size={18} />
        <span>{t('backToGallery')}</span>
      </Link>

      <div className="page-header">
        <h1>{t('settingsTitle')}</h1>
        <p className="page-subtitle">
          {app.name} · {t('kindModule')}
        </p>
      </div>

      <div className="settings-page-tabs" role="tablist" aria-label={t('settingsTitle')}>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`settings-page-tab${tab === item.id ? ' active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            <item.icon size={16} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {!canWrite ? (
        <p className="settings-page-hint" role="status">
          {t('readOnlyHint')}
        </p>
      ) : null}

      <div className="settings-page-form" role="tabpanel">
        {tab === 'general' ? (
          <section className="settings-page-section">
            <h2>{t('tabGeneral')}</h2>
            <p className="settings-page-hint">{t('settingsGeneralHint')}</p>
            <div className="settings-page-field">
              <label htmlFor="chamber-name">{t('name')}</label>
              <input
                id="chamber-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="ds-control"
                disabled={!canWrite}
              />
            </div>
            <div className="settings-page-field">
              <label htmlFor="chamber-desc">{t('description')}</label>
              <textarea
                id="chamber-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={!canWrite}
              />
            </div>
            <div className="settings-page-field">
              <label>{t('apiName')}</label>
              <input type="text" value={app.api_name} disabled readOnly className="ds-control"/>
            </div>
            {error ? (
              <p className="settings-page-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="settings-page-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={saving || !canWrite}
                onClick={save}
              >
                {saving ? t('saving') : t('save')}
              </button>
              {saved ? <span className="settings-page-saved">{t('saved')}</span> : null}
            </div>

            <div className="settings-page-danger">
              <h3>{t('dangerZone')}</h3>
              <p className="settings-page-hint">{t('deleteHint')}</p>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleting || !canWrite}
                onClick={() => void doDelete()}
              >
                {deleting ? t('deleting') : t('delete')}
              </button>
            </div>
          </section>
        ) : null}

        {tab === 'service' ? (
          <section className="settings-page-section">
            <h2>{t('tabService')}</h2>
            <p className="settings-page-hint">{t('settingsServiceHint')}</p>
            {error ? (
              <p className="settings-page-error" role="alert">
                {error}
              </p>
            ) : null}
            {serviceSavedFlash ? <p className="settings-page-saved">{t('saved')}</p> : null}
            <ModuleServiceBindingEditor
              initial={app.bindings?.k8s}
              saving={serviceSaving}
              readOnly={!canWrite}
              onSave={saveService}
            />
          </section>
        ) : null}
      </div>
    </div>
  );
}
