import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Maximize, Network, Redo2, Trash2, Undo2 } from 'lucide-react';
import type { ObjectLinkGroup } from '../../../data/ontologyApi';
import type { CanvasLayout } from './GraphCanvas';
import { linkGroupKey } from './objectGraphModel';

const LAYOUTS: { value: CanvasLayout; labelKey: string }[] = [
  { value: '', labelKey: 'layoutDefault' },
  { value: 'lr', labelKey: 'layoutLr' },
  { value: 'rl', labelKey: 'layoutRl' },
  { value: 'td', labelKey: 'layoutTd' },
  { value: 'bu', labelKey: 'layoutBu' },
  { value: 'radialout', labelKey: 'layoutRadialOut' },
  { value: 'radialin', labelKey: 'layoutRadialIn' },
];

/**
 * The toolbar above the canvas: the Search Around menu (what is adjacent to the selection), layout, delete, undo,
 * and fit. Everything here acts on the current selection — the canvas itself does not explain itself.
 */
export function GraphToolbar({
  selectedCount,
  groups,
  expanded,
  layout,
  onLayout,
  onExpandGroup,
  onExpandAll,
  onShortestPath,
  onLinksOnGraph,
  onDelete,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onFit,
  onClear,
  hasNodes,
}: {
  selectedCount: number;
  /** The selected node's neighbour groups (with totals); null while loading or when nothing is selected. */
  groups: ObjectLinkGroup[] | null;
  /** Per group key, how many of its neighbours were already added. */
  expanded: Record<string, number>;
  layout: CanvasLayout;
  onLayout: (layout: CanvasLayout) => void;
  onExpandGroup: (group: ObjectLinkGroup, offset: number) => void;
  onExpandAll: () => void;
  onShortestPath: () => void;
  onLinksOnGraph: () => void;
  onDelete: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFit: () => void;
  onClear: () => void;
  hasNodes: boolean;
}) {
  const { t } = useTranslation('objectExplorer');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="object-graph__toolbar">
      <div className="object-graph__menu-wrap" ref={wrapRef}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={selectedCount === 0}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="menu"
        >
          <Network size={14} aria-hidden />
          {t('graphSearchAround')}
        </button>
        {open && selectedCount > 0 ? (
          <div className="object-graph__menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="object-graph__menu-item object-graph__menu-item--default"
              onClick={() => {
                setOpen(false);
                onExpandAll();
              }}
            >
              {t('graphAllLinked')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="object-graph__menu-item object-graph__menu-item--default"
              disabled={selectedCount !== 2}
              onClick={() => {
                setOpen(false);
                onShortestPath();
              }}
            >
              {t('graphShortestPath')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="object-graph__menu-item object-graph__menu-item--default"
              disabled={!hasNodes}
              onClick={() => {
                setOpen(false);
                onLinksOnGraph();
              }}
            >
              {t('graphLinksOnGraph')}
            </button>
            {selectedCount === 1 && groups && groups.length > 0 ? (
              <div className="object-graph__menu-sep" role="separator" />
            ) : null}
            {selectedCount === 1
              ? (groups ?? []).map((group) => {
                  const key = linkGroupKey(group);
                  const added = expanded[key] ?? 0;
                  const count = group.count ?? group.objects.length;
                  const done = count > 0 && added >= count;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="menuitem"
                      className="object-graph__menu-item"
                      disabled={done || count === 0}
                      onClick={() => {
                        setOpen(false);
                        onExpandGroup(group, added);
                      }}
                    >
                      <span className="object-graph__menu-dir" aria-hidden>
                        {group.direction === 'out' ? '→' : '←'}
                      </span>
                      <span className="object-graph__menu-name">{group.name}</span>
                      <span className="object-graph__menu-target">{group.target_type_name}</span>
                      <span className="object-graph__menu-count">
                        {added > 0 ? `${added}/${count}` : count}
                      </span>
                    </button>
                  );
                })
              : null}
          </div>
        ) : null}
      </div>

      {/* ds-control-exempt: compact `.ds-graph-layout-select`: a toolbar control, not a form field */}
      <select
        className="ds-graph-layout-select"
        value={layout}
        onChange={(e) => onLayout(e.target.value as CanvasLayout)}
        aria-label={t('layoutMode')}
      >
        {LAYOUTS.map((entry) => (
          <option key={entry.value} value={entry.value}>
            {t(entry.labelKey)}
          </option>
        ))}
      </select>

      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={selectedCount === 0}
        onClick={onDelete}
      >
        <Trash2 size={14} aria-hidden />
        {t('graphDelete')}
      </button>

      <button
        type="button"
        className="ds-icon-button"
        disabled={!canUndo}
        onClick={onUndo}
        title={t('graphUndo')}
        aria-label={t('graphUndo')}
      >
        <Undo2 size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="ds-icon-button"
        disabled={!canRedo}
        onClick={onRedo}
        title={t('graphRedo')}
        aria-label={t('graphRedo')}
      >
        <Redo2 size={16} aria-hidden />
      </button>

      <span className="object-graph__toolbar-spacer" />

      <button
        type="button"
        className="ds-icon-button"
        onClick={onFit}
        disabled={!hasNodes}
        title={t('graphFit')}
        aria-label={t('graphFit')}
      >
        <Maximize size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={onClear}
        disabled={!hasNodes}
      >
        {t('graphClear')}
      </button>
    </div>
  );
}
