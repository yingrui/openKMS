import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TableRowMenu } from '../../styles/design-system/TableRowMenu';
import { clampWidth, columnWidth, SELECT_COLUMN_WIDTH, type ColumnWidths } from './columnLayout';
import { parseSortList, sortRank } from './objectSetSort';

/**
 * The Results table's header: sort, hide, freeze, resize and reorder — each control on the column it acts on.
 *
 * These belong in the header rather than in a settings panel because they are all "about this column": a reader who
 * wants a column gone is looking at it. The panel stays for the bulk case (which columns, in what order).
 */
export function ObjectSetTableHead({
  columns,
  sort,
  onSort,
  headers,
  widths,
  frozen,
  offsets,
  allSelected,
  onToggleAll,
  onHide,
  onFreeze,
  onResize,
  onMove,
}: {
  columns: { name: string }[];
  sort: string;
  onSort: (prop: string) => void;
  headers?: Record<string, string>;
  widths: ColumnWidths;
  frozen: number;
  /** Where each column starts, measured on the rendered table: a stretched column is wider than its declared width. */
  offsets: number[];
  allSelected: boolean;
  onToggleAll: () => void;
  onHide: (name: string) => void;
  onFreeze: (count: number) => void;
  onResize: (name: string, width: number) => void;
  onMove: (from: number, to: number) => void;
}) {
  const { t } = useTranslation('explore');
  const [dragging, setDragging] = useState<number | null>(null);
  const [resizing, setResizing] = useState<{ name: string; startX: number; width: number } | null>(
    null
  );

  /* The pointer drives the width, not the header: a resize that stops when the cursor leaves the handle is a resize
     the reader has to fight. */
  useEffect(() => {
    if (!resizing) return;
    const move = (event: PointerEvent) =>
      onResize(resizing.name, clampWidth(resizing.width + event.clientX - resizing.startX));
    const up = () => setResizing(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [onResize, resizing]);

  const sortState = (name: string): 'ascending' | 'descending' | 'none' => {
    const term = parseSortList(sort).find((entry) => entry.prop === name);
    if (!term) return 'none';
    return term.desc ? 'descending' : 'ascending';
  };

  const pinned = (index: number) =>
    index < frozen ? ({ position: 'sticky', left: offsets[index] ?? 0 } as const) : undefined;

  return (
    <thead>
      <tr>
        <th scope="col" className="object-set-select" style={{ width: SELECT_COLUMN_WIDTH }}>
          <input
            type="checkbox"
            checked={allSelected}
            onChange={onToggleAll}
            aria-label={t('objectSet.selectAll')}
          />
        </th>
        {columns.map((column, index) => {
          const name = column.name;
          const state = sortState(name);
          const rank = sortRank(sort, name);
          const isFrozen = index < frozen;
          return (
            <th
              key={name}
              aria-sort={state}
              className={isFrozen ? 'object-set-frozen' : undefined}
              style={{ width: columnWidth(widths, name), ...pinned(index) }}
              draggable
              onDragStart={() => setDragging(index)}
              onDragEnd={() => setDragging(null)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging !== null) onMove(dragging, index);
                setDragging(null);
              }}
            >
              <button
                type="button"
                className="object-set-sort"
                onClick={() => onSort(name)}
                title={t('objectSet.sortBy', { name: headers?.[name] ?? name })}
              >
                {headers?.[name] ?? name}
                {state === 'ascending' ? ' ↑' : state === 'descending' ? ' ↓' : ''}
                {rank > 1 ? <span className="object-set-sort__rank">{rank}</span> : null}
              </button>
              <TableRowMenu
                label={t('objectSet.columnMenu', { name: headers?.[name] ?? name })}
                items={[
                  { label: t('objectSet.hideColumn'), onSelect: () => onHide(name) },
                  isFrozen && frozen === index + 1
                    ? { label: t('objectSet.unfreeze'), onSelect: () => onFreeze(0) }
                    : { label: t('objectSet.freezeTo'), onSelect: () => onFreeze(index + 1) },
                  ...(widths[name]
                    ? [{ label: t('objectSet.resetWidth'), onSelect: () => onResize(name, 0) }]
                    : []),
                ]}
              />
              <span
                className="object-set-resize"
                role="separator"
                aria-orientation="vertical"
                aria-label={t('objectSet.resizeColumn', { name: headers?.[name] ?? name })}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setResizing({ name, startX: event.clientX, width: columnWidth(widths, name) });
                }}
              />
            </th>
          );
        })}
      </tr>
    </thead>
  );
}
