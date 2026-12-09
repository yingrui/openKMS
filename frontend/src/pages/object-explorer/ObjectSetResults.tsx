import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns3 } from 'lucide-react';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { ObjectSetColumnsDialog } from './ObjectSetColumnsDialog';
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
  visible,
  sort,
  selected,
  onSort,
  onColumns,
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
  widths,
  frozen,
  wrap,
  onResize,
  onFreeze,
  onMoveColumn,
  onOpenRow,
  onWrap,
}: {
  total: number | null;
  instances: ObjectInstanceResponse[];
  properties: PropertyDef[];
  /** The properties to show, in order. */
  visible: string[];
  sort: string;
  selected: Set<string>;
  onSort: (prop: string) => void;
  onColumns: (next: string[]) => void;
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
  /** Column widths and how many stay pinned — the same for both tables of a comparison, so they line up. */
  widths: Record<string, number>;
  frozen: number;
  wrap: boolean;
  onResize: (name: string, width: number) => void;
  onFreeze: (count: number) => void;
  onMoveColumn: (from: number, to: number) => void;
  onOpenRow: (id: string) => void;
  onWrap: (wrap: boolean) => void;
}) {
  const { t } = useTranslation('explore');
  const [configuring, setConfiguring] = useState(false);
  const propertyNames = properties.map((property) => property.name);
  /* The chosen order is the order: filtering properties by membership quietly re-sorted them by declaration. */
  const columns = visible
    .map((name) => properties.find((property) => property.name === name))
    .filter((property): property is PropertyDef => property !== undefined);
  return (
    <>
      {/* The table's own header: what it is, and the two controls that configure it in bulk. */}
      <div className="object-set-section">
        <h2 className="object-set-section__title">{t('objectSet.objectsTitle')}</h2>
        <div className="object-set-section__controls">
          <label className="object-set-page-size">
            <span>{t('objectSet.pageSize')}</span>
            <select
              className="ds-control ds-control--compact"
              value={String(pageSize)}
              onChange={(event) => onPageSize(Number(event.target.value))}
            >
              {[50, 100, 200, 500].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setConfiguring(true)}
          >
            <Columns3 size={14} aria-hidden />
            {t('objectSet.configureColumns')}
          </button>
        </div>
      </div>
      <ObjectSetColumnsDialog
        open={configuring}
        onClose={() => setConfiguring(false)}
        pageSize={pageSize}
        onPageSize={onPageSize}
        wrap={wrap}
        onWrap={onWrap}
        columns={visible}
        properties={propertyNames}
        headers={columnHeaders}
        details={columnDetails}
        rawColumns={rawColumns}
        onToggleRaw={onToggleRawColumn}
        onChange={onColumns}
      />
      <div className={baseline ? 'object-set-compare' : undefined}>
        <div>
          {baseline ? (
            <p className="object-set-compare__label">
              {t('objectSet.compareCurrent', { count: total ?? instances.length })}
            </p>
          ) : null}
          {visible.length === 0 ? (
            <p className="ds-dialog__hint">{t('objectSet.noColumns')}</p>
          ) : (
            <ObjectSetResultsTable
              onOpenRow={onOpenRow}
              widths={widths}
              frozen={frozen}
              wrap={wrap}
              onResize={onResize}
              onFreeze={onFreeze}
              /* Hiding one column is the same choice as unticking it in the panel: one write, one place. */
              onHide={(name) => onColumns(visible.filter((column) => column !== name))}
              onMove={onMoveColumn}
              instances={instances}
              columns={columns}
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
        </div>
        {baseline ? (
          <div>
            <p className="object-set-compare__label">
              {t('objectSet.compareBaseline', { name: baseline.label, count: baseline.total })}
            </p>
            <ObjectSetResultsTable
              onOpenRow={onOpenRow}
              widths={widths}
              frozen={frozen}
              wrap={wrap}
              onResize={onResize}
              onFreeze={onFreeze}
              onHide={() => undefined}
              onMove={() => undefined}
              instances={baseline.rows}
              columns={columns}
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
