import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ChevronDown, ChevronRight } from 'lucide-react';
import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import { cellText } from './cellText';

/**
 * The Explore view's right rail: the objects the charts are describing.
 *
 * A chart tells you the shape of a set and never which objects are in it. Switching to Results to find out costs the
 * shape. Twenty rows beside the charts answer "which ones" without either — and the ones you pick there are the ones
 * an action runs on, so the rail is a working surface, not a decoration.
 */
export function ObjectSetResultsPreview({
  instances,
  total,
  properties,
  displayProperty,
  sort,
  onSort,
  headers,
  labels,
  selected,
  onToggle,
  onOpen,
  onViewAll,
}: {
  instances: ObjectInstanceResponse[];
  total: number | null;
  properties: PropertyDef[];
  /** The type's display property: the card's subject. */
  displayProperty?: string | null;
  sort: string;
  onSort: (next: string) => void;
  headers?: Record<string, string>;
  labels?: Record<string, Record<string, string>>;
  selected: Set<string>;
  onToggle: (id: string) => void;
  /** Read one object on its own: the rail selects for actions, and opens for looking. */
  onOpen: (id: string) => void;
  onViewAll: () => void;
}) {
  const { t } = useTranslation('explore');
  const [open, setOpen] = useState(true);
  const sorting = sort.replace(/^-/, '');
  /* The card's subject is the thing a person would name: the type's display property when it declares one, else the
     first column that reads as a name (a resolved reference like `Distributor · name`) rather than as a value. */
  const resolved = properties.find((property) => headers?.[property.name] !== undefined);
  const titleProp = displayProperty ?? resolved?.name ?? properties[0]?.name ?? '';
  const value = (row: ObjectInstanceResponse, name: string) => {
    const raw = row.data?.[name];
    return labels?.[name]?.[String(raw ?? '')] ?? cellText(raw);
  };
  /* An unresolved id is not a second line: twelve hex characters say nothing about which object this is. */
  const isId = (text: string) => /^[0-9a-f]{8}-[0-9a-f]{4}/i.test(text);
  return (
    <aside className="object-set-preview" aria-label={t('objectSet.previewTitle')}>
      <div className="object-set-preview__head">
        <span className="object-set-preview__title">
          {t('objectSet.previewTitle')}
          {total !== null ? <span className="object-set-preview__count">{total}</span> : null}
        </span>
        <button
          type="button"
          className="object-set-preview__collapse"
          aria-expanded={open}
          aria-label={t(open ? 'objectSet.previewCollapse' : 'objectSet.previewExpand')}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        </button>
        <label className="object-set-preview__sort">
          <span>{t('objectSet.previewSort')}</span>
          <select
            className="ds-control ds-control--compact"
            value={sorting}
            onChange={(event) => onSort(event.target.value)}
          >
            <option value="">—</option>
            {properties.map((property) => (
              <option key={property.name} value={property.name}>
                {headers?.[property.name] ?? property.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {open ? (
      <ul className="object-set-preview__list">
        {instances.map((row) => {
          const others = properties
            .filter((property) => property.name !== titleProp)
            .map((property) => value(row, property.name))
            .filter((text) => text && text !== '—' && !isId(text))
            .slice(0, 2);
          return (
            <li key={row.id}>
              <div
                className={`object-set-preview__row${selected.has(row.id) ? ' is-selected' : ''}`}
              >
                <input
                  type="checkbox"
                  className="ds-checkbox"
                  checked={selected.has(row.id)}
                  aria-label={t('objectSet.selectObject', { name: value(row, titleProp) })}
                  onChange={() => onToggle(row.id)}
                />
                <button
                  type="button"
                  className="object-set-preview__text"
                  onClick={() => onOpen(row.id)}
                >
                  <span className="object-set-preview__name">{value(row, titleProp)}</span>
                  <span className="object-set-preview__meta">{others.join(' · ')}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      ) : null}
      {open ? (
      <button type="button" className="btn-link object-set-preview__all" onClick={onViewAll}>
        {t('objectSet.previewAll')}
        <ArrowRight size={14} aria-hidden />
      </button>
      ) : null}
    </aside>
  );
}
