import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { ObjectSetTableHead } from './ObjectSetTableHead';
import { cellText } from './cellText';
import { columnWidth, SELECT_COLUMN_WIDTH, type ColumnWidths } from './columnLayout';
import { rowSatisfies } from './inlineEditCriteria';

/** The editor for one inline-editable property: its declared type decides, not a plain text box. */
function inlineEditor(
  action: ActionApplicability,
  prop: string
): { inputType: string; choices: string[] } {
  const schema = action.input_schema as
    | { properties?: Record<string, { type?: string; enum?: string[] }> }
    | null;
  const param = action.inline_edit?.param ?? prop;
  const spec = schema?.properties?.[param];
  if (spec?.type === 'boolean') return { inputType: 'text', choices: ['true', 'false'] };
  if (spec?.enum && spec.enum.length > 0) return { inputType: 'text', choices: spec.enum };
  if (spec?.type === 'number' || spec?.type === 'integer') return { inputType: 'number', choices: [] };
  if (spec?.type === 'string' && /date|time/i.test(param)) return { inputType: 'date', choices: [] };
  return { inputType: 'text', choices: [] };
}

/** Keep the row's own type: typing `1` into a boolean column would otherwise store the string "true". */
const coerce = (draft: string, previous: unknown): unknown => {
  if (typeof previous === 'boolean') return draft.trim().toLowerCase() === 'true' || draft.trim() === '1';
  if (typeof previous === 'number') {
    const number = Number(draft);
    return Number.isFinite(number) ? number : previous;
  }
  return draft;
};

/**
 * The results perspective: the same object set as rows, sortable, selectable.
 *
 * Selection exists for the one thing rows can do that charts cannot — name a handful of objects and act on them.
 * The boxes are therefore the entry point to Actions, not a bulk-edit affordance of their own.
 */
export function ObjectSetResultsTable({
  instances,
  columns,
  sort,
  onSort,
  selected,
  onToggle,
  onToggleAll,
  inlineActions,
  onInlineSubmit,
  labels,
  headers,
  widths,
  frozen,
  wrap,
  onResize,
  onFreeze,
  onHide,
  onMove,
  onOpenRow,
}: {
  instances: ObjectInstanceResponse[];
  /** The properties to show, in the order chosen — part of the layout, not of the table. */
  columns: PropertyDef[];
  sort: string;
  onSort: (prop: string) => void;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  /** Actions that edit one property in place, keyed by that property. */
  inlineActions?: Record<string, ActionApplicability>;
  onInlineSubmit?: (action: ActionApplicability, row: ObjectInstanceResponse, value: unknown) => void;
  /** `column → id → name`, so an id column reads as the object it points at. */
  labels?: Record<string, Record<string, string>>;
  /** Column → the name it shows instead of the stored property name ("经销商 · name"). */
  headers?: Record<string, string>;
  /** How wide each column is drawn, and how many stay pinned while the rest scroll. */
  widths: ColumnWidths;
  frozen: number;
  /** Long text wraps instead of being cut — the reader's choice, saved with the layout. */
  wrap: boolean;
  onResize: (name: string, width: number) => void;
  onFreeze: (count: number) => void;
  onHide: (name: string) => void;
  onMove: (from: number, to: number) => void;
  /** Read one object on its own — the row's subject is the way in. */
  onOpenRow?: (id: string) => void;
}) {
  const { t } = useTranslation('explore');
  const allSelected = instances.length > 0 && instances.every((row) => selected.has(row.id));
  /* Which cell is being edited, and its draft value: one at a time, because the table is a reading surface. */
  const [editing, setEditing] = useState<{ rowId: string; prop: string } | null>(null);
  const [draft, setDraft] = useState('');
  /* Where the pinned columns start. Measured rather than computed: a table stretched to the screen makes every column
     wider than the width the reader dragged, and offsets built from the dragged numbers would drift. A ResizeObserver
     keeps them right while the window changes, too. */
  const tableRef = useRef<HTMLTableElement>(null);
  const [offsets, setOffsets] = useState<number[]>([]);
  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const all = [...table.querySelectorAll('thead th')];
        /* The selection box is pinned too — it is how a selection is made, and it must not scroll away from the
           columns it selects. Pinned columns therefore start after it. */
        const next: number[] = [];
        let left = all[0]?.getBoundingClientRect().width ?? 0;
        const cells = all.slice(1, frozen + 1);
        for (const cell of cells) {
          next.push(left);
          left += cell.getBoundingClientRect().width;
        }
        setOffsets((current) =>
          current.length === next.length && current.every((value, index) => value === next[index])
            ? current
            : next
        );
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [columns, frozen, widths]);
  const pinned = (index: number) =>
    index < frozen ? ({ position: 'sticky', left: offsets[index] ?? 0 } as const) : undefined;

  /* Keyboard: the table is a reading surface, so reading it must not require a mouse — ↓ ↑ move, Space selects,
     Enter opens the object. */
  const [active, setActive] = useState<number | null>(null);
  const rowsRef = useRef<(HTMLTableRowElement | null)[]>([]);
  useEffect(() => {
    if (active === null) return;
    rowsRef.current[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    /* Inside an inline editor or a header menu, the keys belong to that control. */
    if (['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const next = current === null ? (step === 1 ? 0 : instances.length - 1) : current + step;
        return Math.max(0, Math.min(instances.length - 1, next));
      });
      return;
    }
    if (active === null) return;
    const row = instances[active];
    if (!row) return;
    if (event.key === ' ') {
      event.preventDefault();
      onToggle(row.id);
    } else if (event.key === 'Enter' && onOpenRow) {
      event.preventDefault();
      onOpenRow(row.id);
    } else if (event.key === 'Escape') {
      setActive(null);
    }
  };

  return (
    <div
      className="ds-table-wrap ds-table-wrap--scroll"
      tabIndex={0}
      role="presentation"
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
      {/* The declared widths are the table's width: with `table-layout: fixed` alone the browser squeezed eight
          columns into the screen and no column was ever the width the reader dragged. */}
      <table
        className={`ds-table object-set-table${wrap ? ' is-wrap' : ''}`}
        ref={tableRef}
        style={{
          width:
            SELECT_COLUMN_WIDTH +
            columns.reduce((sum, column) => sum + columnWidth(widths, column.name), 0),
        }}
      >
        <ObjectSetTableHead
          columns={columns}
          sort={sort}
          onSort={onSort}
          headers={headers}
          widths={widths}
          frozen={frozen}
          offsets={offsets}
          allSelected={allSelected}
          onToggleAll={onToggleAll}
          onHide={onHide}
          onFreeze={onFreeze}
          onResize={(name, width) => onResize(name, width)}
          onMove={onMove}
        />
        <tbody>
          {instances.map((row, rowIndex) => (
            <tr
              key={row.id}
              ref={(element) => {
                rowsRef.current[rowIndex] = element;
              }}
              className={[
                selected.has(row.id) ? 'is-selected' : '',
                active === rowIndex ? 'is-active' : '',
              ]
                .filter(Boolean)
                .join(' ') || undefined}
              aria-current={active === rowIndex ? 'true' : undefined}
            >
              <td className="object-set-select">
                <input
                  type="checkbox"
                  checked={selected.has(row.id)}
                  onChange={() => onToggle(row.id)}
                  aria-label={t('objectSet.selectObject', {
                    name: String(row.data?.[columns[0]?.name ?? ''] ?? row.id),
                  })}
                />
              </td>
              {columns.map((p, index) => {
                const pin = pinned(index) ?? {};
                const frozenClass = index < frozen ? ' object-set-frozen' : '';
                const action = inlineActions?.[p.name];
                const editable =
                  action !== undefined && rowSatisfies(row.data ?? {}, action.submission_criteria);
                const isEditing = editing?.rowId === row.id && editing.prop === p.name;
                if (editable && isEditing) {
                  const editor = inlineEditor(action, p.name);
                  const commit = (value: unknown) => {
                    onInlineSubmit?.(action, row, value);
                    setEditing(null);
                  };
                  return (
                    <td key={p.name} className={`object-set-inline${frozenClass}`} style={pin}>
                      {editor.choices.length > 0 ? (
                        <select
                          className="ds-control ds-control--compact"
                          autoFocus
                          value={draft}
                          aria-label={t('objectSet.inlineEdit', { name: p.name })}
                          onChange={(event) => commit(coerce(event.target.value, row.data?.[p.name]))}
                          onBlur={() => setEditing(null)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') setEditing(null);
                          }}
                        >
                          {editor.choices.map((choice) => (
                            <option key={choice} value={choice}>
                              {choice}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          className="ds-control ds-control--compact"
                          type={editor.inputType}
                          autoFocus
                          value={draft}
                          aria-label={t('objectSet.inlineEdit', { name: p.name })}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') setEditing(null);
                            if (event.key === 'Enter') commit(coerce(draft, row.data?.[p.name]));
                          }}
                          onBlur={() => setEditing(null)}
                        />
                      )}
                    </td>
                  );
                }
                const raw = row.data?.[p.name];
                const name = labels?.[p.name]?.[String(raw ?? '')];
                return (
                  <td
                    key={p.name}
                    style={pin}
                    className={`${action ? 'object-set-inline' : ''}${frozenClass}`.trim() || undefined}
                    title={name ? `${name} (${String(raw)})` : undefined}
                    onDoubleClick={
                      editable
                        ? () => {
                            setEditing({ rowId: row.id, prop: p.name });
                            setDraft(String(row.data?.[p.name] ?? ''));
                          }
                        : undefined
                    }
                  >
                    {onOpenRow && index === 0 ? (
                      <button
                        type="button"
                        className="object-set-open"
                        onClick={() => onOpenRow(row.id)}
                      >
                        {name ?? cellText(raw)}
                      </button>
                    ) : (
                      <span>{name ?? cellText(raw)}</span>
                    )}
                    {editable ? (
                      <button
                        type="button"
                        className="object-set-inline__edit"
                        aria-label={t('objectSet.inlineEdit', { name: p.name })}
                        onClick={() => {
                          setEditing({ rowId: row.id, prop: p.name });
                          setDraft(String(row.data?.[p.name] ?? ''));
                        }}
                      >
                        <Pencil size={12} aria-hidden />
                      </button>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
