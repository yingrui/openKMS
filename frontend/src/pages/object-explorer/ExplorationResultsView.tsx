import { useTranslation } from 'react-i18next';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { Loading } from '../../styles/design-system/Loading';
import { ObjectSetResults } from './ObjectSetResults';
import type { useTableActions } from './useTableActions';

/**
 * The Results view: the set's rows, with the whole screen.
 *
 * Explore shapes the set; this is where it is read, selected and acted on. One view at a time — a table sharing the
 * screen with a chart grid is a table with eight rows in it.
 */
export function ExplorationResultsView({
  loading,
  instances,
  rowsEmpty,
  header,
  selection,
  table,
  paging,
  columns,
  onColumns,
  columnLayout,
  onMoveColumn,
  onOpenRow,
}: {
  loading: boolean;
  instances: ObjectInstanceResponse[];
  rowsEmpty: string;
  header: {
    total: number | null;
    properties: PropertyDef[];
    sort: string;
    onSort: (prop: string) => void;
    baseline: React.ComponentProps<typeof ObjectSetResults>['baseline'];
  };
  selection: { ids: Set<string>; onToggle: (id: string) => void; onToggleAll: () => void };
  table: ReturnType<typeof useTableActions> & {
    onInlineSubmit: (action: ActionApplicability, row: ObjectInstanceResponse, value: unknown) => void;
  };
  paging: { pageSize: number; onPageSize: (size: number) => void; onLoadMore: () => void };
  columns: string[];
  onColumns: (next: string[]) => void;
  onOpenRow: (id: string) => void;
  /** Widths and the frozen count, with the handlers that change them. */
  columnLayout: {
    widths: Record<string, number>;
    frozen: number;
    wrap: boolean;
    resize: (name: string, width: number) => void;
    freeze: (count: number) => void;
    setWrap: (wrap: boolean) => void;
  };
  /** Reordering writes the column list, which is the page's business, not the layout state's. */
  onMoveColumn: (from: number, to: number) => void;
}) {
  const { t } = useTranslation('explore');
  if (loading) return <Loading label={t('objectSet.rowsLoading')} page />;
  if (instances.length === 0) return <EmptyState title={rowsEmpty} />;
  return (
    <ObjectSetResults
      total={header.total}
      instances={instances}
      properties={header.properties}
      sort={header.sort}
      onSort={header.onSort}
      baseline={header.baseline}
      selected={selection.ids}
      onToggle={selection.onToggle}
      onToggleAll={selection.onToggleAll}
      columnDetails={table.columnDetails}
      rawColumns={table.rawColumns}
      onToggleRawColumn={table.toggleRawColumn}
      inlineActions={table.inlineActions}
      onInlineSubmit={table.onInlineSubmit}
      labels={table.columnLabels}
      columnHeaders={table.columnHeaders}
      visible={columns}
      onColumns={onColumns}
      widths={columnLayout.widths}
      frozen={columnLayout.frozen}
      wrap={columnLayout.wrap}
      onWrap={columnLayout.setWrap}
      onResize={columnLayout.resize}
      onFreeze={columnLayout.freeze}
      onMoveColumn={onMoveColumn}
      onOpenRow={onOpenRow}
      shown={instances.length}
      pageSize={paging.pageSize}
      onPageSize={paging.onPageSize}
      onLoadMore={paging.onLoadMore}
    />
  );
}
