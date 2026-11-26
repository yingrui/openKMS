import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil } from 'lucide-react';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import { rowSatisfies } from './inlineEditCriteria';
import { parseSortList, sortRank } from './objectSetSort';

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

const cellText = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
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
}) {
  const { t } = useTranslation('explore');
  const sortState = (name: string): 'ascending' | 'descending' | 'none' => {
    const term = parseSortList(sort).find((entry) => entry.prop === name);
    if (!term) return 'none';
    return term.desc ? 'descending' : 'ascending';
  };
  const allSelected = instances.length > 0 && instances.every((row) => selected.has(row.id));
  /* Which cell is being edited, and its draft value: one at a time, because the table is a reading surface. */
  const [editing, setEditing] = useState<{ rowId: string; prop: string } | null>(null);
  const [draft, setDraft] = useState('');
  return (
    <div className="ds-table-wrap ds-table-wrap--scroll">
      <table className="ds-table object-set-table">
        <thead>
          <tr>
            <th scope="col" className="object-set-select">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={onToggleAll}
                aria-label={t('objectSet.selectAll')}
              />
            </th>
            {columns.map((p) => {
              const state = sortState(p.name);
              const rank = sortRank(sort, p.name);
              return (
                <th key={p.name} aria-sort={state}>
                  <button
                    type="button"
                    className="object-set-sort"
                    onClick={() => onSort(p.name)}
                    title={t('objectSet.sortBy', { name: headers?.[p.name] ?? p.name })}
                  >
                    {headers?.[p.name] ?? p.name}
                    {state === 'ascending' ? ' ↑' : state === 'descending' ? ' ↓' : ''}
                    {rank > 1 ? (
                      <span className="object-set-sort__rank">{rank}</span>
                    ) : null}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {instances.map((row) => (
            <tr key={row.id} className={selected.has(row.id) ? 'is-selected' : undefined}>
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
              {columns.map((p) => {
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
                    <td key={p.name} className="object-set-inline">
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
                    className={action ? 'object-set-inline' : undefined}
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
                    <span>{name ?? cellText(raw)}</span>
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
