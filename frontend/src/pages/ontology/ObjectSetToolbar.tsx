import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelRight, Redo2, Undo2 } from 'lucide-react';
import { ObjectSetChartAdd } from './ObjectSetChartAdd';
import { ObjectSetSearch } from './ObjectSetSearch';
import { ResourceViewToggle } from '../../styles/design-system/ResourceViewToggle';
import type { Perspective } from './objectSetUrl';

export interface PivotOption {
  key: string;
  label: string;
  viaName: string;
  targetTypeId: string;
  link: string;
}

/**
 * The exploration's controls: take back the last change, search the set, or change its subject through a link.
 *
 * Undo sits first because it is the one control a reader reaches for mid-thought; the pivot menu is last because
 * changing the subject is a different question, not another filter.
 */
export function ObjectSetToolbar({
  search,
  onSearch,
  pivots,
  canPivot,
  pivotBlockedReason,
  onPivot,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  addable,
  onAddChart,
  perspective,
  onPerspective,
  railOpen,
  onToggleRail,
}: {
  search: string;
  onSearch: (next: string) => void;
  pivots: PivotOption[];
  canPivot: boolean;
  pivotBlockedReason: string;
  onPivot: (targetTypeId: string, link: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** Properties a chart can be added for, and the handler. The action lives here, not inside the chart grid. */
  addable: { value: string; label: string }[];
  onAddChart: (prop: string) => void;
  perspective: Perspective;
  onPerspective: (next: Perspective) => void;
  /** The Results rail is on screen, or was put away — one control for it is visible at a time. */
  railOpen: boolean;
  onToggleRail: () => void;
}) {
  const { t } = useTranslation('explore');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="object-set-toolbar">
      <div className="object-set-undo">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!canUndo}
          aria-label={t('objectSet.undo')}
          title={t('objectSet.undo')}
          onClick={onUndo}
        >
          <Undo2 size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!canRedo}
          aria-label={t('objectSet.redo')}
          title={t('objectSet.redo')}
          onClick={onRedo}
        >
          <Redo2 size={14} aria-hidden />
        </button>
      </div>
      <ObjectSetSearch search={search} onSearch={onSearch} />
      {/* Always in the same place: a view nobody can find is a view that does not exist. */}
      <ResourceViewToggle
        modes={['explore', 'results'] as const}
        value={perspective}
        onChange={onPerspective}
        labels={{
          explore: t('objectSet.perspectiveExplore'),
          results: t('objectSet.perspectiveResults'),
        }}
      />
      {perspective === 'explore' && !railOpen ? (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onToggleRail}
          title={t('objectSet.previewExpand')}
        >
          <PanelRight size={14} aria-hidden />
          {t('objectSet.previewTitle')}
        </button>
      ) : null}
      {pivots.length > 0 ? (
        <div className="object-set-pivot" ref={rootRef}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-expanded={open}
            disabled={!canPivot}
            title={canPivot ? undefined : pivotBlockedReason}
            onClick={() => setOpen((value) => !value)}
          >
            {t('objectSet.pivot')}
          </button>
          {open && canPivot ? (
            <div className="object-set-pivot__panel" role="menu">
              {pivots.map((pivot) => (
                <button
                  key={pivot.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onPivot(pivot.targetTypeId, pivot.link);
                  }}
                >
                  <span>{pivot.label}</span>
                  <span className="object-set-pivot__via">
                    {t('objectSet.pivotVia', { name: pivot.viaName })}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <ObjectSetChartAdd options={addable} onAdd={onAddChart} />
    </div>
  );
}
