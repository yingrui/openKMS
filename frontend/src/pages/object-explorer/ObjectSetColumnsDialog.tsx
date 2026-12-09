import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Dialog } from '../../styles/design-system/Dialog';
import { SearchField } from '../../styles/design-system/ListToolbar';

/**
 * Which columns the Results table shows, and in what order — the bulk version of the header's per-column menu.
 *
 * Two panes because there are two questions: "what else is there" and "what am I looking at, in what order". The
 * header menu hides one column without opening this; this is for rearranging the whole set.
 */
export function ObjectSetColumnsDialog({
  open,
  onClose,
  columns,
  properties,
  headers,
  details,
  rawColumns,
  onToggleRaw,
  pageSize,
  onPageSize,
  wrap,
  onWrap,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  columns: string[];
  properties: string[];
  headers?: Record<string, string>;
  details?: Record<string, string>;
  rawColumns?: Set<string>;
  onToggleRaw?: (column: string) => void;
  pageSize: number;
  onPageSize: (size: number) => void;
  wrap: boolean;
  onWrap: (wrap: boolean) => void;
  onChange: (next: string[]) => void;
}) {
  const { t } = useTranslation('explore');
  const [search, setSearch] = useState('');
  const matches = (name: string) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return name.toLowerCase().includes(needle) ||
      (headers?.[name] ?? '').toLowerCase().includes(needle);
  };
  const available = properties.filter((name) => !columns.includes(name) && matches(name));
  const label = (name: string) => headers?.[name] ?? name;

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <Dialog open={open} onClose={onClose} title={t('objectSet.configureColumns')} size="lg">
      <div className="object-set-columns-dialog__options">
        <label className="object-set-columns-dialog__option">
          <input
            type="checkbox"
            className="ds-checkbox"
            checked={wrap}
            onChange={(event) => onWrap(event.target.checked)}
          />
          <span>{t('objectSet.wrapText')}</span>
        </label>
        <label className="object-set-columns-dialog__option">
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
      </div>
      <div className="object-set-columns-dialog">
        <div className="object-set-columns-dialog__pane">
          <div className="object-set-columns-dialog__head">
            <SearchField
              value={search}
              onChange={setSearch}
              label={t('objectSet.searchColumns')}
              compact
            />
          </div>
          <ul className="object-set-columns-dialog__list">
            {available.map((name) => (
              <li key={name}>
                <label className="object-set-columns-dialog__row">
                  <input
                    type="checkbox"
                    className="ds-checkbox"
                    checked={false}
                    aria-label={t('objectSet.showColumn', { name: label(name) })}
                    onChange={() => onChange([...columns, name])}
                  />
                  <span className="object-set-columns-dialog__label">
                    {label(name)}
                    {details?.[name] ? (
                      <span className="object-set-columns-dialog__detail">{name}</span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="object-set-columns-dialog__foot">
            <button
              type="button"
              className="btn-link"
              onClick={() => onChange([...columns, ...available])}
            >
              {t('objectSet.showAllColumns')}
            </button>
          </div>
        </div>

        <div className="object-set-columns-dialog__pane">
          <div className="object-set-columns-dialog__head">
            <span className="object-set-columns-dialog__caption">
              {t('objectSet.shownColumns', { count: columns.length })}
            </span>
            <button type="button" className="btn-link" onClick={() => onChange([])}>
              {t('objectSet.hideAllColumns')}
            </button>
          </div>
          <ul className="object-set-columns-dialog__list">
            {columns.map((name, index) => (
              <li key={name}>
                <div className="object-set-columns-dialog__row">
                  <label className="object-set-columns-dialog__check">
                    <input
                      type="checkbox"
                      className="ds-checkbox"
                      checked
                      aria-label={t('objectSet.hideColumnNamed', { name: label(name) })}
                      onChange={() => onChange(columns.filter((column) => column !== name))}
                    />
                    <span className="object-set-columns-dialog__label">
                      {label(name)}
                      {details?.[name] ? (
                        <span className="object-set-columns-dialog__detail">{name}</span>
                      ) : null}
                    </span>
                  </label>
                  {details?.[name] && onToggleRaw ? (
                    <button
                      type="button"
                      className="btn-link object-set-columns-dialog__raw"
                      onClick={() => onToggleRaw(name)}
                    >
                      {rawColumns?.has(name) ? t('objectSet.columnShowName') : t('objectSet.columnShowRaw')}
                    </button>
                  ) : null}
                  <span className="object-set-columns-dialog__order">
                    <button
                      type="button"
                      aria-label={t('objectSet.columnEarlier', { name: label(name) })}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ChevronLeft size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={t('objectSet.columnLater', { name: label(name) })}
                      disabled={index === columns.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ChevronRight size={14} aria-hidden />
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
