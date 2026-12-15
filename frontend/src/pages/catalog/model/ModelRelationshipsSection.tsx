import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { useAsyncData } from '../../../hooks/useAsyncData';
import { fetchDatasetJoins, type DatasetJoinResponse } from '../../../data/joinsApi';
import { EntityViewHeader, EntityViewPanel } from '../../shared/EntityViewShell';
import {
  ResourceViewToggle,
  TableRowActionCell,
  TableRowActions,
} from '../../../styles/design-system/index';
import { useSemanticModelDetail } from './useSemanticModelDetail';
import { Loading } from "../../../styles/design-system";
import {
  DatasetErGraph,
  type ErGraphLink,
  type ErGraphNode,
} from '../../../components/catalog/DatasetErGraph';
import { datasetLabel } from '../../shared/datasetLabel';

/**
 * Model → Relationships: the FK edges **among the datasets in scope**. Relationships are
 * catalog-owned and shared by every model, so this view is read-only — it shows what the
 * model's joins rely on and links to the one place they are edited.
 */
export function ModelRelationshipsSection() {
  const { t } = useTranslation('ontology');
  const navigate = useNavigate();
  const { model, allDatasets } = useSemanticModelDetail();
  /** The picture is the answer to "how are these tables wired"; the list is the detail behind it. */
  const [view, setView] = useState<'graph' | 'list'>('graph');
  const memberIds = useMemo(() => new Set(model.dataset_ids), [model.dataset_ids]);

  const { data: joins, loading, error } = useAsyncData(
    () =>
      fetchDatasetJoins().then((page) =>
        page.items.filter(
          (j) => memberIds.has(j.from_dataset_id) && memberIds.has(j.to_dataset_id),
        ),
      ),
    [memberIds],
  );

  useEffect(() => {
    if (error) toast.error(error instanceof Error ? error.message : t('datasets.loadFailed'));
  }, [error, t]);

  /**
   * The same drawing the Catalog uses (`DatasetsListPage`): every dataset in scope is a box, an
   * unconnected one included — a table nobody joins is a fact about the model, not a reason to hide
   * it. Columns are the key columns plus whatever the joins here run on.
   */
  const graphNodes: ErGraphNode[] = useMemo(() => {
    const byId = new Map(allDatasets.map((d) => [d.id, d]));
    const scoped = joins ?? [];
    return model.datasets.map((ref) => {
      const full = byId.get(ref.id);
      const touching = scoped.filter(
        (j) => j.from_dataset_id === ref.id || j.to_dataset_id === ref.id,
      );
      const used = new Set<string>(full?.primary_key_columns ?? []);
      for (const join of touching) {
        const own = join.from_dataset_id === ref.id ? join.from_columns : join.to_columns;
        for (const column of own) used.add(column);
      }
      return {
        id: ref.id,
        name: full ? datasetLabel(full) : ref.name,
        joins: touching.length,
        columns: [...used],
      };
    });
  }, [allDatasets, joins, model.datasets]);

  const graphLinks: ErGraphLink[] = useMemo(
    () =>
      (joins ?? []).map((j) => ({
        source: j.from_dataset_id,
        target: j.to_dataset_id,
        fromColumn: j.from_columns[0],
        toColumn: j.to_columns[0],
        required: j.required,
        fromUnique: j.from_unique,
      })),
    [joins],
  );

  const nameOf = (j: DatasetJoinResponse) =>
    j.from_dataset_name ?? model.datasets.find((d) => d.id === j.from_dataset_id)?.name ?? '';

  const aiText = (ai: Record<string, unknown> | null) =>
    typeof ai?.instructions === 'string' && ai.instructions ? ai.instructions : t('datasets.dash');

  return (
    <>
      <EntityViewHeader
        title={t('datasets.relationships')}
        subtitle={t('dataModel.relationshipCount', { count: joins?.length ?? 0 })}
        actions={
          <>
            <ResourceViewToggle
              modes={['graph', 'list']}
              value={view}
              onChange={setView}
              labels={{ graph: t('dataModel.viewErDiagram') }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                navigate(
                  (joins?.length ?? 0) > 0 && joins
                    ? `/datasets/${joins[0].from_dataset_id}/relationships`
                    : '/datasets',
                )
              }
            >
              <ExternalLink size={16} aria-hidden />
              {t('dataModel.manageInCatalog')}
            </button>
          </>
        }
      />

      {loading ? (
        <EntityViewPanel>
          <Loading label={t('shared.loading')} inline />
        </EntityViewPanel>
      ) : view === 'graph' ? (
        <DatasetErGraph
          nodes={graphNodes}
          links={graphLinks}
          onOpen={(id) => navigate(`/datasets/${id}/relationships`)}
          emptyLabel={t('dataModel.noRelationships')}
          fill
          storageKey={`openkms_er_graph_v1_model_${model.id}`}
        />
      ) : (
        <EntityViewPanel>
            {(joins?.length ?? 0) === 0 ? (
            <p className="ds-entity-view__readonly">{t('dataModel.noRelationships')}</p>
          ) : (
            <div className="ds-table-wrap ds-table-wrap--flush">
              <table className="ds-table">
                <thead>
                  <tr>
                    <th>{t('datasets.fieldName')}</th>
                    <th>{t('dataModel.relationshipEnds')}</th>
                    <th>{t('datasets.joinColumns')}</th>
                    <th>{t('dataModel.relationshipKind')}</th>
                    <th>{t('datasets.aiContext')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(joins ?? []).map((j) => (
                    <tr key={j.id}>
                      <td>
                        <strong>{j.name ?? `${nameOf(j)} → ${j.to_dataset_name}`}</strong>
                      </td>
                      <td>
                        <code>
                          {j.from_dataset_name} → {j.to_dataset_name}
                        </code>
                      </td>
                      <td>
                        <code>
                          {j.from_columns.join(', ')} = {j.to_columns.join(', ')}
                        </code>
                      </td>
                      <td>
                        {j.required ? t('datasets.joinRequired') : t('dataModel.joinOptional')}
                      </td>
                      <td>{aiText(j.ai_context)}</td>
                      <TableRowActionCell>
                        <TableRowActions>
                          <Link
                            to={`/datasets/${j.from_dataset_id}/relationships`}
                            className="ds-table-row-action"
                            title={t('dataModel.openInCatalog')}
                            aria-label={t('dataModel.openInCatalog')}
                          >
                            <ExternalLink size={16} aria-hidden />
                          </Link>
                        </TableRowActions>
                      </TableRowActionCell>
                    </tr>
                  ))}
                </tbody>
              </table>
          </div>
          )}
        </EntityViewPanel>
      )}
    </>
  );
}
