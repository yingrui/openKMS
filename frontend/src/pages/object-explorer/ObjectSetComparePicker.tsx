import { useCallback, useRef, useState } from 'react';
import { useDismissable } from '../../hooks/useDismissable';
import { useTranslation } from 'react-i18next';
import { GitCompareArrows } from 'lucide-react';
import type { ExplorationResponse } from '../../data/explorationsApi';

/**
 * Choosing what the charts are compared against.
 *
 * A number in isolation is a fact; a number next to last week's is a decision. Three baselines cover the questions
 * people bring: everyone (is this group unusual?), a saved exploration (is this scenario better?), or nothing.
 */
export function ObjectSetComparePicker({
  label,
  explorations,
  onChange,
  /** Why comparing is not on offer right now, or null when it is. */
  reason,
  /** Open the editor for a set written on the spot. */
  onCustom,
  /** Why "everyone" answers nothing right now (the set already *is* everyone), or null. */
  everyoneReason,
}: {
  /** `null` when nothing is being compared; otherwise the baseline's name, shown on the button. */
  label: string | null;
  explorations: ExplorationResponse[];
  onChange: (target: string) => void;
  reason?: string | null;
  onCustom?: () => void;
  everyoneReason?: string | null;
}) {
  const { t } = useTranslation('explore');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, close, rootRef);

  const pick = (next: string) => {
    setOpen(false);
    onChange(next);
  };

  return (
    <div className="object-set-compare" ref={rootRef}>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        aria-expanded={reason ? undefined : open}
        disabled={Boolean(reason)}
        title={reason ?? undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <GitCompareArrows size={14} aria-hidden />
        {label ? t('objectSet.compareWith', { name: label }) : t('objectSet.compare')}
      </button>
      {open && !reason ? (
        <div className="object-set-compare__panel" role="menu">
          <button type="button" role="menuitem" onClick={() => pick('')}>
            {t('objectSet.compareNone')}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={Boolean(everyoneReason)}
            title={everyoneReason ?? undefined}
            onClick={() => pick('all')}
          >
            {t('objectSet.compareAll')}
          </button>
          {explorations.length > 0 ? (
            <p className="object-set-compare__label">{t('objectSet.compareExplorations')}</p>
          ) : null}
          {explorations.map((row) => (
            <button key={row.id} type="button" role="menuitem" onClick={() => pick(row.id)}>
              <span className="object-set-compare__name">{row.name}</span>
              <span className="object-set-compare__meta">
                {row.object_type_name ?? row.object_type_id}
              </span>
            </button>
          ))}
          {onCustom ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onCustom();
              }}
            >
              <span className="object-set-compare__name">{t('objectSet.compareCustomNew')}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
