import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useDismissable } from '../../hooks/useDismissable';

/**
 * Choosing the property a condition is about — by name, not by scrolling a list of labels.
 *
 * A type has a dozen properties and its neighbours add more; at that size a flat dropdown is a wall of labels with no
 * way to ask "the one with city in it". The panel sorts by the label a reader sees (not the storage name) and filters
 * as it is typed, and it lists every property that may be conditioned, including `@link/prop`.
 */
export function FilterPropertyPicker({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (next: string) => void;
}) {
  const { t } = useTranslation('explore');
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, close, rootRef);

  const label = options.find((option) => option.value === value)?.label ?? value;
  const needle = typed.trim().toLowerCase();
  const shown = options
    .filter(
      (option) =>
        !needle ||
        option.label.toLowerCase().includes(needle) ||
        option.value.toLowerCase().includes(needle)
    )
    .sort((left, right) => left.label.localeCompare(right.label, 'zh-Hans-CN'));

  return (
    <div className="filter-prop" ref={rootRef}>
      <button
        type="button"
        className="ds-control ds-control--compact filter-prop__button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="filter-prop__label">{label}</span>
        <ChevronDown size={13} aria-hidden />
      </button>
      {open ? (
        <div className="filter-prop__panel">
          <input
            className="ds-control ds-control--compact"
            autoFocus
            value={typed}
            placeholder={t('objectSet.filterPropSearch')}
            aria-label={t('objectSet.filterPropSearch')}
            onChange={(event) => setTyped(event.target.value)}
          />
          <ul role="listbox" aria-label={t('objectSet.filterProp')}>
            {shown.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={option.value === value ? 'is-selected' : undefined}
                  onClick={() => {
                    onChange(option.value);
                    setTyped('');
                    setOpen(false);
                  }}
                >
                  {option.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
