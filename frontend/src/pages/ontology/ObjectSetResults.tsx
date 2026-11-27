import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { ObjectSetColumnPicker } from './ObjectSetColumnPicker';
import { ObjectSetResultsTable } from './ObjectSetResultsTable';

/**
 * The results perspective: which columns are shown, how they are ordered, and the rows as a table.
 *
 * The column choice belongs to the layout rather than to the table, so it is saved with the exploration: an
 * exploration that answers a question should come back answering it in the same shape.
 */
export function ObjectSetResults({
  total,
  instances,
  properties,
  tables,
  sort,
  selected,
  onSort,
  onTables,
  onToggle,
  onToggleAll,
  inlineActions,
  onInlineSubmit,
  labels,
  columnHeaders,
  columnDetails,
  rawColumns,
  onToggleRawColumn,
  baseline,
  shown,
  pageSize,
  onPageSize,
  onLoadMore,
}: {
  total: number | null;
  instances: ObjectInstanceResponse[];
  properties: PropertyDef[];
  /** One entry per table on screen: that table's property names, in order. */
  tables: string[][];
  sort: string;
  selected: Set<string>;
  onSort: (prop: string) => void;
  onTables: (next: string[][]) => void;
  columnDetails?: Record<string, string>;
  rawColumns?: Set<string>;
  onToggleRawColumn?: (column: string) => void;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  inlineActions?: Record<string, ActionApplicability>;
  onInlineSubmit?: (action: ActionApplicability, row: ObjectInstanceResponse, value: unknown) => void;
  labels?: Record<string, Record<string, string>>;
  columnHeaders?: Record<string, string>;
  /** How many rows are on screen, and the way to get the next page of the same set. */
  /** The comparison set's rows: the same columns, read-only, beside the current set. */
  baseline?: { label: string; rows: ObjectInstanceResponse[]; total: number } | null;
  shown: number;
  /** How many rows one page asks for; "load more" adds another page. */
  pageSize: number;
  onPageSize: (size: number) => void;
  onLoadMore: () => void;
}) {
  const { t } = useTranslation('explore');
  const propertyNames = properties.map((property) => property.name);
  /* The chosen order is the order: filtering properties by membership quietly re-sorted them by declaration. */
  const columnsOf = (visible: string[]) =>
    visible
      .map((name) => properties.find((property) => property.name === name))
      .filter((property): property is PropertyDef => property !== undefined);
  const replace = (index: number, next: string[]) =>
    onTables(tables.map((table, position) => (position === index ? next : table)));
  /* A second table starts as the first one does — the reader narrows it from there. Two tables of the same set share
     their rows, so the second is a different view of the same objects, not a different query. */
  const addTable = () => onTables([...tables, tables[0] ?? propertyNames]);
  return (
    <>
      <div className="object-set-section">
        <h2 className="object-set-section__title">{t('objectSet.objectsTitle')}</h2>
        <div className="object-set-section__controls">
          <button type="button" className="btn btn-secondary btn-sm" onClick={addTable}>
            <Plus size={14} aria-hidden />
            {t('objectSet.addTable')}
          </button>
        </div>
      </div>
      <div className={baseline ? 'object-set-compare' : undefined}>
        <div>
          {baseline ? (
            <p className="object-set-compare__label">
              {t('objectSet.compareCurrent', { count: total ?? instances.length })}
            </p>
          ) : null}
          {tables.map((visible, index) => (
            <section className="object-set-tables__item" key={index}>
              <div className="object-set-tables__head">
                <div className="object-set-tables__controls">
                  <ObjectSetColumnPicker
                    columns={visible}
                    properties={propertyNames}
                    onChange={(next) => replace(index, next)}
                    details={columnDetails}
                    headers={columnHeaders}
                    rawColumns={rawColumns}
                    onToggleRaw={onToggleRawColumn}
                    pageSize={pageSize}
                    onPageSize={onPageSize}
                  />
                  <button
                    type="button"
                    className="object-set-tables__remove"
                    aria-label={t('objectSet.removeTable')}
                    title={tables.length > 1 ? t('objectSet.removeTable') : t('objectSet.lastTable')}
                    disabled={tables.length === 1}
                    onClick={() => onTables(tables.filter((_, position) => position !== index))}
                  >
                    <X size={14} aria-hidden />
                  </button>
                </div>
              </div>
              {visible.length === 0 ? (
                <p className="ds-dialog__hint">{t('objectSet.noColumns')}</p>
              ) : (
                <ObjectSetResultsTable
                  instances={instances}
                  columns={columnsOf(visible)}
                  sort={sort}
                  onSort={onSort}
                  selected={selected}
                  onToggle={onToggle}
                  onToggleAll={onToggleAll}
                  inlineActions={inlineActions}
                  onInlineSubmit={onInlineSubmit}
                  labels={labels}
                  headers={columnHeaders}
                />
              )}
            </section>
          ))}
        </div>
        {baseline ? (
          <div>
            <p className="object-set-compare__label">
              {t('objectSet.compareBaseline', { name: baseline.label, count: baseline.total })}
            </p>
            <ObjectSetResultsTable
              instances={baseline.rows}
              columns={columnsOf(tables[0] ?? [])}
              sort=""
              onSort={() => undefined}
              selected={new Set()}
              onToggle={() => undefined}
              onToggleAll={() => undefined}
              labels={labels}
              headers={columnHeaders}
            />
          </div>
        ) : null}
      </div>
      {/* Paging belongs after the rows it pages through. */}
      {total !== null && total > shown ? (
        <div className="object-set-more">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onLoadMore}>
            {t('objectSet.loadMore', { shown, total })}
          </button>
        </div>
      ) : null}
    </>
  );
}
