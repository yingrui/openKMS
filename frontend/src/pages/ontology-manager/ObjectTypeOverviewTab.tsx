import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Database, ExternalLink, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '../../contexts/AuthContext';
import { useConfirm } from '../../contexts/ConfirmContext';
import { ObjectTypeHierarchyPanel } from './ObjectTypeHierarchyPanel';
import {
  declarePropertiesFromGraph,
  fetchUndeclaredProperties,
  purgeObjectTypeInstances,
  type UndeclaredProperties,
} from '../../data/ontologyApi';
import { CheckRow } from '../../styles/design-system';
import {
  EntityViewField,
  EntityViewHeader,
  EntityViewPanel,
  EntityViewStat,
  EntityViewStats,
} from '../shared/EntityViewShell';
import { useObjectTypeDetail } from './useObjectTypeDetail';

export function ObjectTypeOverviewTab() {
  const { t } = useTranslation('ontology');
  const confirm = useConfirm();
  const { isAdmin } = useAuth();
  /* What the graph holds that this type does not declare: a chart can only use a declared property. */
  const [undeclared, setUndeclared] = useState<UndeclaredProperties | null>(null);
  const {
    objectType,
    relatedLinks,
    relatedActions,
    relatedFunctions,
    name,
    setName,
    apiName,
    setApiName,
    description,
    setDescription,
    isMasterData,
    isHidden,
    setIsHidden,
    searchProperties,
    setSearchProperties,
    setIsMasterData,
    displayProperty,
    setDisplayProperty,
    properties,
    neo4jDataSources,
    saving,
    indexing,
    onSave,
    onIndex,
    reload,
  } = useObjectTypeDetail();
  const [neo4jId, setNeo4jId] = useState(neo4jDataSources[0]?.id || '');
  const [purgeConfirm, setPurgeConfirm] = useState('');
  const [purging, setPurging] = useState(false);
  const purgePhrase = `PURGE ${objectType.name}`;

  useEffect(() => {
    if (!neo4jId && neo4jDataSources[0]) setNeo4jId(neo4jDataSources[0].id);
  }, [neo4jId, neo4jDataSources]);

  const handlePurgeType = async () => {
    if (purgeConfirm.trim() !== purgePhrase) {
      toast.error(t('objectTypes.purgeConfirmMismatch'));
      return;
    }
    if (
      !(await confirm({
        title: t('objectTypes.purgeTypeTitle'),
        message: t('objectTypes.purgeTypeHint'),
        confirmLabel: t('objectTypes.purgeTypeAction'),
        danger: true,
      }))
    ) {
      return;
    }
    setPurging(true);
    try {
      const res = await purgeObjectTypeInstances(objectType.id, {
        confirm: purgePhrase,
        neo4j_data_source_id: neo4jId || undefined,
      });
      toast.success(
        t('objectTypes.purgeSuccess', {
          objects: res.object_instances_deleted,
          links: res.link_instances_deleted,
          nodes: res.neo4j_nodes_deleted,
          rels: res.neo4j_relationships_deleted,
        }),
      );
      setPurgeConfirm('');
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('objectTypes.purgeFailed'));
    } finally {
      setPurging(false);
    }
  };

  const relatedLinksValue =
    relatedLinks.length === 0
      ? '—'
      : relatedLinks.map((lt, i) => (
          <span key={lt.id}>
            {i > 0 ? ', ' : ''}
            <Link to={`/ontology-manager/link-types/${lt.id}`}>{lt.name}</Link>
          </span>
        ));
  const relatedActionsValue =
    relatedActions.length === 0
      ? '—'
      : relatedActions.map((a, i) => (
          <span key={a.id}>
            {i > 0 ? ', ' : ''}
            <Link to={`/ontology-manager/action-types/${a.id}`}>{a.display_name}</Link>
          </span>
        ));
  const relatedFunctionsValue =
    relatedFunctions.length === 0
      ? '—'
      : relatedFunctions.map((fn, i) => (
          <span key={fn.id}>
            {i > 0 ? ', ' : ''}
            <Link to={`/ontology-manager/functions/${fn.id}`}>{fn.display_name}</Link>
          </span>
        ));

  useEffect(() => {
    let cancelled = false;
    void fetchUndeclaredProperties(objectType.id)
      .then((res) => {
        if (!cancelled) setUndeclared(res);
      })
      .catch(() => {
        if (!cancelled) setUndeclared(null);
      });
    return () => {
      cancelled = true;
    };
  }, [objectType.id]);

  return (
    <>
      <EntityViewHeader
        title={t('objectTypes.overview')}
        subtitle={objectType.description || t('objectTypes.noDescription')}
        actions={
          <>
            <Link
              to={`/ontology-manager/object-types/${objectType.id}/instances`}
              className="btn btn-secondary"
            >
              <ExternalLink size={16} aria-hidden />
              {t('objectTypes.openInstances')}
            </Link>
            <button type="button" className="btn btn-primary" onClick={() => void onSave()} disabled={saving}>
              <Save size={16} aria-hidden />
              {saving ? t('shared.saving') : t('shared.save')}
            </button>
          </>
        }
      />
      <EntityViewStats>
        <EntityViewStat label={t('objectTypes.dataset')} value={objectType.dataset_name || '—'} />
        <EntityViewStat label={t('objectTypes.properties')} value={(objectType.properties || []).length} />
        <EntityViewStat label={t('objectTypes.instances')} value={objectType.instance_count} />
        <EntityViewStat label={t('objectTypes.relatedLinkTypes')} value={relatedLinksValue} />
        <EntityViewStat label={t('objectTypes.relatedActions')} value={relatedActionsValue} />
        <EntityViewStat label={t('objectTypes.relatedFunctions')} value={relatedFunctionsValue} />
      </EntityViewStats>
      {undeclared && undeclared.missing.length > 0 ? (
        <p className="object-type-undeclared">
          {t('objectTypes.undeclared', { count: undeclared.missing.length })}
          <code>{undeclared.missing.slice(0, 6).join(', ')}</code>
          <button
            type="button"
            className="btn-link"
            onClick={() => {
              void declarePropertiesFromGraph(objectType.id).then(() => {
                setUndeclared({ ...undeclared, declared: undeclared.in_graph, missing: [] });
                toast.success(t('objectTypes.undeclaredDone'));
                void reload();
              });
            }}
          >
            {t('objectTypes.undeclaredFix')}
          </button>
        </p>
      ) : null}
      <EntityViewPanel title={t('objectTypes.general')} description={t('objectTypes.generalHint')}>
        <div className="ds-entity-view__form">
          <EntityViewField label={t('objectTypes.name')}>
            <input className="ds-control" value={name} onChange={(e) => setName(e.target.value)} />
          </EntityViewField>
          <EntityViewField label={t('objectTypes.apiName')}>
            {objectType.api_name ? (
              <code className="ds-entity-view__code" title={t('objectTypes.apiNameFixed')}>
                {objectType.api_name}
              </code>
            ) : (
              <input
                className="ds-control"
                value={apiName}
                onChange={(e) => setApiName(e.target.value)}
                placeholder={t('objectTypes.apiName')}
                title={t('objectTypes.apiNameHint')}
              />
            )}
          </EntityViewField>
          <EntityViewField label={t('objectTypes.description')}>
            <textarea
              className="ds-control"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </EntityViewField>
          <CheckRow
            checked={isMasterData}
            onChange={setIsMasterData}
            title={t('objectTypes.masterData')}
            hint={t('objectTypes.masterDataHint')}
          />
          <CheckRow
            checked={isHidden}
            onChange={setIsHidden}
            title={t('objectTypes.hidden')}
            hint={t('objectTypes.hiddenHint')}
          />
          <EntityViewField
            label={t('objectTypes.searchProperties')}
            hint={t('objectTypes.searchPropertiesHint')}
          >
            <input
              className="ds-control"
              value={searchProperties}
              onChange={(e) => setSearchProperties(e.target.value)}
              placeholder={t('objectTypes.searchPropertiesPlaceholder')}
            />
          </EntityViewField>
          <EntityViewField label={t('objectTypes.displayProperty')}>
            <select
              className="ds-control"
              value={displayProperty}
              onChange={(e) => setDisplayProperty(e.target.value)}
            >
              <option value="">{t('objectTypes.none')}</option>
              {properties
                .filter((p) => p.name.trim() && p.enabled !== false)
                .map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
            </select>
          </EntityViewField>
        </div>
      </EntityViewPanel>
      <ObjectTypeHierarchyPanel
        objectTypeId={objectType.id}
        canEdit={isAdmin}
        onChanged={() => void reload()}
      />
      {(objectType.dataset_id || objectType.instance_count > 0) && neo4jDataSources.length > 0 ? (
        <EntityViewPanel
          title={t('objectTypes.indexHeading')}
          description={t('objectTypes.indexHint')}
          footer={
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!neo4jId || indexing}
              onClick={() => void onIndex(neo4jId)}
            >
              <Database size={16} aria-hidden />
              {indexing ? t('objectTypes.indexing') : t('objectTypes.index')}
            </button>
          }
        >
          <div className="ds-entity-view__form">
            <EntityViewField label={t('objectTypes.neo4jSource')}>
              <select
                className="ds-control"
                value={neo4jId}
                onChange={(e) => setNeo4jId(e.target.value)}
                disabled={indexing}
              >
                {neo4jDataSources.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.host}:{ds.port ?? 7687})
                  </option>
                ))}
              </select>
            </EntityViewField>
          </div>
        </EntityViewPanel>
      ) : null}
      <EntityViewPanel
        title={t('objectTypes.purgeTypeTitle')}
        description={t('objectTypes.purgeTypeHint')}
        defaultCollapsed
      >
        <div className="ds-entity-view__form ds-ontology-danger-zone ds-ontology-danger-zone--embedded">
          {neo4jDataSources.length > 0 ? (
            <EntityViewField label={t('objectTypes.neo4jSource')}>
              <select
                className="ds-control"
                value={neo4jId}
                onChange={(e) => setNeo4jId(e.target.value)}
                disabled={purging}
              >
                {neo4jDataSources.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.host}:{ds.port ?? 7687})
                  </option>
                ))}
              </select>
            </EntityViewField>
          ) : null}
          <EntityViewField label={t('objectTypes.purgeTypeConfirm', { phrase: purgePhrase })}>
            <input
              className="ds-control"
              type="text"
              value={purgeConfirm}
              onChange={(e) => setPurgeConfirm(e.target.value)}
              disabled={purging}
              autoComplete="off"
              spellCheck={false}
            />
          </EntityViewField>
          <button
            type="button"
            className="btn btn-danger"
            disabled={purging || purgeConfirm.trim() !== purgePhrase}
            onClick={() => void handlePurgeType()}
          >
            {purging ? t('objectTypes.purging') : t('objectTypes.purgeTypeAction')}
          </button>
        </div>
      </EntityViewPanel>
    </>
  );
}
