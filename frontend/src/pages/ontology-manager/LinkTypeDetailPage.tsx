import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Outlet, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Save } from 'lucide-react';
import { toast } from 'sonner';
import { CheckRow } from '../../styles/design-system';
import {
  CARDINALITY_OPTIONS,
  fetchLinkType,
  fetchObjectTypes,
  updateLinkType,
  type LinkTypeResponse,
  type ObjectTypeResponse,
} from '../../data/ontologyApi';
import { fetchDatasets, fetchDatasetMetadata, type DatasetResponse } from '../../data/datasetsApi';
import { LinkTypeDetail } from './LinkTypeDetail';
import { ResourceSharePanel } from '../../components/ResourceSharePanel';
import { RESOURCE_TYPES } from '../../data/resourceAclApi';
import {
  EntityViewField,
  EntityViewHeader,
  EntityViewLoading,
  EntityViewPanel,
  EntityViewShell,
  EntityViewStat,
  EntityViewStats,
} from '../shared/EntityViewShell';
import '../../styles/ontology-admin.scss';
import { datasetLabel } from '../shared/datasetLabel';

type LinkTypeDetailContext = {
  linkType: LinkTypeResponse;
  objectTypes: ObjectTypeResponse[];
  datasets: DatasetResponse[];
  datasetColumns: { column_name: string }[];
  name: string;
  setName: (v: string) => void;
  /** Frozen identifier; empty when the row predates the column and has not claimed one. */
  apiName: string;
  setApiName: (v: string) => void;
  description: string;
  setDescription: (v: string) => void;
  sourceId: string;
  setSourceId: (v: string) => void;
  targetId: string;
  setTargetId: (v: string) => void;
  cardinality: string;
  setCardinality: (v: string) => void;
  isTransitive: boolean;
  setIsTransitive: (v: boolean) => void;
  datasetId: string;
  setDatasetId: (v: string) => void;
  sourceKeyProperty: string;
  setSourceKeyProperty: (v: string) => void;
  targetKeyProperty: string;
  setTargetKeyProperty: (v: string) => void;
  sourceDatasetColumn: string;
  setSourceDatasetColumn: (v: string) => void;
  targetDatasetColumn: string;
  setTargetDatasetColumn: (v: string) => void;
  saving: boolean;
  onSave: () => Promise<void>;
};

const LinkTypeDetailCtx = createContext<LinkTypeDetailContext | null>(null);

function useLinkTypeDetail(): LinkTypeDetailContext {
  const ctx = useContext(LinkTypeDetailCtx);
  if (!ctx) throw new Error('useLinkTypeDetail requires LinkTypeDetailPage');
  return ctx;
}

export function LinkTypeDetailPage() {
  const { t } = useTranslation('ontology');
  const { linkTypeId = '' } = useParams();
  const [linkType, setLinkType] = useState<LinkTypeResponse | null>(null);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);
  const [datasets, setDatasets] = useState<DatasetResponse[]>([]);
  const [datasetColumns, setDatasetColumns] = useState<{ column_name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [apiName, setApiName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [cardinality, setCardinality] = useState('one-to-many');
  const [isTransitive, setIsTransitive] = useState(false);
  const [datasetId, setDatasetId] = useState('');
  const [sourceKeyProperty, setSourceKeyProperty] = useState('');
  const [targetKeyProperty, setTargetKeyProperty] = useState('');
  const [sourceDatasetColumn, setSourceDatasetColumn] = useState('');
  const [targetDatasetColumn, setTargetDatasetColumn] = useState('');

  const applyLinkType = useCallback((lt: LinkTypeResponse) => {
    setLinkType(lt);
    setName(lt.name);
    setApiName(lt.api_name || '');
    setDescription(lt.description || '');
    setSourceId(lt.source_object_type_id);
    setTargetId(lt.target_object_type_id);
    setCardinality(lt.cardinality || 'one-to-many');
    setIsTransitive(Boolean(lt.is_transitive));
    setDatasetId(lt.dataset_id || '');
    setSourceKeyProperty(lt.source_key_property || '');
    setTargetKeyProperty(lt.target_key_property || '');
    setSourceDatasetColumn(lt.source_dataset_column || '');
    setTargetDatasetColumn(lt.target_dataset_column || '');
  }, []);

  const load = useCallback(async () => {
    if (!linkTypeId) return;
    setLoading(true);
    try {
      const [lt, objsRes, dsRes] = await Promise.all([
        fetchLinkType(linkTypeId),
        fetchObjectTypes({ includeHidden: true }),
        fetchDatasets(),
      ]);
      applyLinkType(lt);
      setObjectTypes(objsRes.items);
      setDatasets(dsRes.items);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('linkTypes.loadFailed'));
      setLinkType(null);
    } finally {
      setLoading(false);
    }
  }, [linkTypeId, applyLinkType, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (cardinality === 'many-to-many' && datasetId) {
      fetchDatasetMetadata(datasetId)
        .then((cols) => setDatasetColumns(cols))
        .catch(() => setDatasetColumns([]));
    } else {
      setDatasetColumns([]);
    }
  }, [cardinality, datasetId]);

  const onSave = useCallback(async () => {
    if (!linkTypeId || !name.trim() || !sourceId || !targetId) return;
    setSaving(true);
    try {
      const updated = await updateLinkType(linkTypeId, {
        name: name.trim(),
        // Only a row that predates api_name can claim one; sending it again is a rename,
        // which the API refuses (published Functions reference this link type by it).
        ...(linkType?.api_name ? {} : apiName.trim() ? { api_name: apiName.trim() } : {}),
        description: description.trim() || undefined,
        source_object_type_id: sourceId,
        target_object_type_id: targetId,
        cardinality,
        is_transitive: isTransitive,
        dataset_id: datasetId || undefined,
        source_key_property: sourceKeyProperty || undefined,
        target_key_property: targetKeyProperty || undefined,
        source_dataset_column: sourceDatasetColumn || undefined,
        target_dataset_column: targetDatasetColumn || undefined,
      });
      applyLinkType(updated);
      toast.success(t('linkTypes.saved'));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('linkTypes.saveFailed'));
    } finally {
      setSaving(false);
    }
  }, [
    linkTypeId,
    name,
    description,
    sourceId,
    targetId,
    cardinality,
    datasetId,
    sourceKeyProperty,
    targetKeyProperty,
    sourceDatasetColumn,
    targetDatasetColumn,
    apiName,
    linkType?.api_name,
    applyLinkType,
    t,
  ]);

  const value = useMemo(
    () =>
      linkType
        ? {
            linkType,
            objectTypes,
            datasets,
            datasetColumns,
            name,
            setName,
            apiName,
            setApiName,
            description,
            setDescription,
            sourceId,
            setSourceId,
            targetId,
            setTargetId,
            cardinality,
            setCardinality,
            isTransitive,
            setIsTransitive,
            datasetId,
            setDatasetId,
            sourceKeyProperty,
            setSourceKeyProperty,
            targetKeyProperty,
            setTargetKeyProperty,
            sourceDatasetColumn,
            setSourceDatasetColumn,
            targetDatasetColumn,
            setTargetDatasetColumn,
            saving,
            onSave,
          }
        : null,
    [
      linkType,
      objectTypes,
      datasets,
      datasetColumns,
      name,
      apiName,
      description,
      sourceId,
      targetId,
      cardinality,
      isTransitive,
      datasetId,
      sourceKeyProperty,
      targetKeyProperty,
      sourceDatasetColumn,
      targetDatasetColumn,
      saving,
      onSave,
      isTransitive,
    ],
  );

  if (loading) {
    return <EntityViewLoading label={t('shared.loading')} />;
  }

  if (!linkType || !value) {
    return (
      <p className="page-subtitle">
        {t('linkTypes.notFound')}{' '}
        <Link to="/ontology-manager/link-types">{t('linkTypes.backToList')}</Link>
      </p>
    );
  }

  const base = `/ontology-manager/link-types/${linkTypeId}`;

  return (
    <LinkTypeDetailCtx.Provider value={value}>
      <EntityViewShell
        backTo="/ontology-manager/link-types"
        backLabel={t('linkTypes.backToList')}
        title={linkType.name}
        meta={linkType.cardinality}
        navItems={[
          { to: base, label: t('linkTypes.overview'), end: true },
          { to: `${base}/instances`, label: t('linkTypes.instances') },
          { to: `${base}/datasources`, label: t('linkTypes.datasources') },
          { to: `${base}/sharing`, label: t('linkTypes.sharing') },
        ]}
      >
        <Outlet />
      </EntityViewShell>
    </LinkTypeDetailCtx.Provider>
  );
}

export function LinkTypeOverviewTab() {
  const { t } = useTranslation('ontology');
  const {
    linkType,
    objectTypes,
    name,
    setName,
    apiName,
    setApiName,
    description,
    setDescription,
    sourceId,
    setSourceId,
    targetId,
    setTargetId,
    cardinality,
    setCardinality,
    isTransitive,
    setIsTransitive,
    sourceKeyProperty,
    setSourceKeyProperty,
    targetKeyProperty,
    setTargetKeyProperty,
    saving,
    onSave,
  } = useLinkTypeDetail();

  const sourceOt = objectTypes.find((o) => o.id === sourceId);
  const targetOt = objectTypes.find((o) => o.id === targetId);
  const sourceProps = sourceOt?.properties ?? [];
  const targetProps = targetOt?.properties ?? [];

  return (
    <>
      <EntityViewHeader
        title={t('linkTypes.overview')}
        subtitle={linkType.description || t('linkTypes.noDescription')}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void onSave()} disabled={saving}>
            <Save size={16} aria-hidden />
            {saving ? t('shared.saving') : t('shared.save')}
          </button>
        }
      />
      <EntityViewStats>
        <EntityViewStat
          label={t('linkTypes.source')}
          value={
            sourceOt ? (
              <Link to={`/ontology-manager/object-types/${sourceOt.id}`}>{sourceOt.name}</Link>
            ) : (
              sourceId
            )
          }
        />
        <EntityViewStat
          label={t('linkTypes.target')}
          value={
            targetOt ? (
              <Link to={`/ontology-manager/object-types/${targetOt.id}`}>{targetOt.name}</Link>
            ) : (
              targetId
            )
          }
        />
        <EntityViewStat label={t('linkTypes.cardinality')} value={linkType.cardinality} />
        <EntityViewStat label={t('linkTypes.instances')} value={linkType.link_count} />
      </EntityViewStats>
      <EntityViewPanel title={t('linkTypes.general')} description={t('linkTypes.generalHint')}>
        <div className="ds-entity-view__form">
          <EntityViewField label={t('linkTypes.name')}>
            <input className="ds-control" value={name} onChange={(e) => setName(e.target.value)} />
          </EntityViewField>
          <EntityViewField label={t('linkTypes.apiName')}>
            {linkType.api_name ? (
              <code className="ds-entity-view__code" title={t('linkTypes.apiNameFixed')}>
                {linkType.api_name}
              </code>
            ) : (
              <input
                className="ds-control"
                value={apiName}
                onChange={(e) => setApiName(e.target.value)}
                placeholder={t('linkTypes.apiName')}
                title={t('linkTypes.apiNameHint')}
              />
            )}
          </EntityViewField>
          <EntityViewField label={t('linkTypes.description')}>
            <textarea
              className="ds-control"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </EntityViewField>
          <EntityViewField label={t('linkTypes.source')}>
            <select
              className="ds-control"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              {objectTypes.map((ot) => (
                <option key={ot.id} value={ot.id}>
                  {ot.name}
                </option>
              ))}
            </select>
          </EntityViewField>
          <EntityViewField label={t('linkTypes.target')}>
            <select
              className="ds-control"
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
            >
              {objectTypes.map((ot) => (
                <option key={ot.id} value={ot.id}>
                  {ot.name}
                </option>
              ))}
            </select>
          </EntityViewField>
          <EntityViewField label={t('linkTypes.cardinality')}>
            <select
              className="ds-control"
              value={cardinality}
              onChange={(e) => setCardinality(e.target.value)}
            >
              {CARDINALITY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </EntityViewField>
          <EntityViewField label={t('linkTypes.transitive')} hint={t('linkTypes.transitiveHint')}>
            <CheckRow
              checked={isTransitive}
              onChange={(checked) => setIsTransitive(checked)}
              title={t('linkTypes.transitiveTitle')}
              hint={t('linkTypes.transitiveHint')}
            />
          </EntityViewField>
          {(cardinality === 'many-to-one' || cardinality === 'one-to-many') && (
            <>
              <EntityViewField label={t('linkTypes.sourceKeyProperty')}>
                <select
                  className="ds-control"
                  value={sourceKeyProperty}
                  onChange={(e) => setSourceKeyProperty(e.target.value)}
                >
                  <option value="">{t('objectTypes.none')}</option>
                  {sourceProps.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </EntityViewField>
              <EntityViewField label={t('linkTypes.targetKeyProperty')}>
                <select
                  className="ds-control"
                  value={targetKeyProperty}
                  onChange={(e) => setTargetKeyProperty(e.target.value)}
                >
                  <option value="">{t('objectTypes.none')}</option>
                  {targetProps.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </EntityViewField>
            </>
          )}
        </div>
      </EntityViewPanel>
    </>
  );
}

export function LinkTypeDatasourcesTab() {
  const { t } = useTranslation('ontology');
  const {
    datasets,
    datasetColumns,
    datasetId,
    setDatasetId,
    cardinality,
    sourceDatasetColumn,
    setSourceDatasetColumn,
    targetDatasetColumn,
    setTargetDatasetColumn,
    saving,
    onSave,
  } = useLinkTypeDetail();

  return (
    <>
      <EntityViewHeader
        title={t('linkTypes.datasources')}
        subtitle={t('linkTypes.datasourcesHint')}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => void onSave()} disabled={saving}>
            <Save size={16} aria-hidden />
            {saving ? t('shared.saving') : t('shared.save')}
          </button>
        }
      />
      <EntityViewPanel>
        <div className="ds-entity-view__form">
          <EntityViewField
            label={t('linkTypes.junctionDataset')}
            hint={cardinality !== 'many-to-many' ? t('linkTypes.datasetOnlyM2M') : undefined}
          >
            <select
              className="ds-control"
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              disabled={cardinality !== 'many-to-many'}
            >
              <option value="">{t('objectTypes.none')}</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {datasetLabel(d)}
                </option>
              ))}
            </select>
          </EntityViewField>
          {cardinality === 'many-to-many' && datasetId ? (
            <>
              <EntityViewField label={t('linkTypes.sourceDatasetColumn')}>
                <select
                  className="ds-control"
                  value={sourceDatasetColumn}
                  onChange={(e) => setSourceDatasetColumn(e.target.value)}
                >
                  <option value="">{t('objectTypes.none')}</option>
                  {datasetColumns.map((c) => (
                    <option key={c.column_name} value={c.column_name}>
                      {c.column_name}
                    </option>
                  ))}
                </select>
              </EntityViewField>
              <EntityViewField label={t('linkTypes.targetDatasetColumn')}>
                <select
                  className="ds-control"
                  value={targetDatasetColumn}
                  onChange={(e) => setTargetDatasetColumn(e.target.value)}
                >
                  <option value="">{t('objectTypes.none')}</option>
                  {datasetColumns.map((c) => (
                    <option key={c.column_name} value={c.column_name}>
                      {c.column_name}
                    </option>
                  ))}
                </select>
              </EntityViewField>
              <p className="ds-entity-view__field-hint">
                <Link to={`/datasets/${datasetId}`}>{t('objectTypes.openDataset')}</Link>
              </p>
            </>
          ) : null}
        </div>
      </EntityViewPanel>
    </>
  );
}

export function LinkTypeSharingTab() {
  const { t } = useTranslation('ontology');
  const { linkTypeId = '' } = useParams();

  return (
    <>
      <EntityViewHeader title={t('linkTypes.sharing')} subtitle={t('linkTypes.sharingHint')} />
      <EntityViewPanel>
        {linkTypeId ? (
          <ResourceSharePanel
            resourceType={RESOURCE_TYPES.linkType}
            resourceId={linkTypeId}
            title={t('linkTypes.sharing')}
          />
        ) : null}
      </EntityViewPanel>
    </>
  );
}

export function LinkTypeSettingsRedirect() {
  const { linkTypeId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const tab = searchParams.get('tab');
  const target =
    tab === 'sharing'
      ? `/ontology-manager/link-types/${linkTypeId}/sharing`
      : `/ontology-manager/link-types/${linkTypeId}`;
  return <Navigate to={target} replace />;
}

/** The link type's edges: the table the standalone page had, and where an edge is added or removed. */
export function LinkTypeInstancesTab() {
  return <LinkTypeDetail embedded />;
}
