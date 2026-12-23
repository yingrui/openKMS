import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Funnel, Maximize, Network, PanelLeftOpen, Redo2, Trash2, Undo2 } from 'lucide-react';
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
  onOpenFilters,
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
  colorForType,
  panelOpen,
  onTogglePanel,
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
  /** Opens the Search Around panel for a relation: filter its neighbours before adding. */
  onOpenFilters: (group: ObjectLinkGroup) => void;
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
  colorForType: (typeId: string) => string;
  panelOpen: boolean;
  onTogglePanel: () => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const [open, setOpen] = useState(false);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const layoutWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!layoutOpen) return;
    const onDown = (e: MouseEvent) => {
      if (layoutWrapRef.current && !layoutWrapRef.current.contains(e.target as Node)) setLayoutOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [layoutOpen]);

  /* Grouped by the object type on the other side, as Vertex's menu is: a type reached by one relation is one row;
     a type reached by several is a heading with a row per relation (via …). */
  const groupsByType = useMemo(() => {
    const map = new Map<string, { typeId: string; typeName: string; items: ObjectLinkGroup[] }>();
    for (const group of groups ?? []) {
      const entry = map.get(group.target_type_id) ?? {
        typeId: group.target_type_id,
        typeName: group.target_type_name,
        items: [],
      };
      entry.items.push(group);
      map.set(group.target_type_id, entry);
    }
    return [...map.values()];
  }, [groups]);

  const needle = filter.trim().toLowerCase();
  const visibleGroups = groupsByType
    .map((entry) => ({
      ...entry,
      items: needle
        ? entry.items.filter(
            (group) =>
              entry.typeName.toLowerCase().includes(needle) ||
              group.name.toLowerCase().includes(needle)
          )
        : entry.items,
    }))
    .filter((entry) => entry.items.length > 0)
    .sort((a, b) => {
      const total = (entry: { items: ObjectLinkGroup[] }) =>
        entry.items.reduce((sum, group) => sum + (group.count ?? group.objects.length), 0);
      return total(b) - total(a);
    });

  const renderGroupRow = (group: ObjectLinkGroup, showType: boolean) => {
    const key = linkGroupKey(group);
    const added = expanded[key] ?? 0;
    const count = group.count ?? group.objects.length;
    const done = count > 0 && added >= count;
    return (
      <div key={key} className="object-graph__menu-row">
        <button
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
          {showType ? (
            <>
              <span
                className="object-graph__swatch"
                style={{ background: colorForType(group.target_type_id) }}
                aria-hidden
              />
              <span className="object-graph__menu-name">{group.target_type_name}</span>
            </>
          ) : null}
          <span className="object-graph__menu-via">{t('graphVia', { name: group.name })}</span>
          <span className="object-graph__menu-count">{added > 0 ? `${added}/${count}` : count}</span>
        </button>
        <button
          type="button"
          className="ds-icon-button object-graph__menu-filter-btn"
          disabled={count === 0}
          title={t('graphFilterAction')}
          aria-label={t('graphFilterAction')}
          onClick={() => {
            setOpen(false);
            onOpenFilters(group);
          }}
        >
          <Funnel size={13} aria-hidden />
        </button>
      </div>
    );
  };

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
      {!panelOpen ? (
        <button
          type="button"
          className="ds-icon-button"
          onClick={onTogglePanel}
          title={t('graphExpandPanel')}
          aria-label={t('graphExpandPanel')}
        >
          <PanelLeftOpen size={16} aria-hidden />
        </button>
      ) : null}
      <div className="object-graph__menu-wrap" ref={wrapRef}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={selectedCount === 0}
          onClick={() => {
            setFilter('');
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-haspopup="menu"
        >
          <Network size={14} aria-hidden />
          {t('graphSearchAround')}
        </button>
        {open && selectedCount > 0 ? (
          <div className="object-graph__menu" role="menu">
            <input
              className="ds-control object-graph__menu-filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('graphSearchAroundFilter')}
              aria-label={t('graphSearchAroundFilter')}
            />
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
            {selectedCount === 1 && visibleGroups.length > 0 ? (
              <div className="object-graph__menu-sep" role="separator" />
            ) : null}
            {selectedCount === 1
              ? visibleGroups.map((entry) =>
                  entry.items.length === 1 ? (
                    <Fragment key={entry.typeId}>{renderGroupRow(entry.items[0], true)}</Fragment>
                  ) : (
                    <div key={entry.typeId} className="object-graph__menu-group">
                      <div className="object-graph__menu-group-head">
                        <span
                          className="object-graph__swatch"
                          style={{ background: colorForType(entry.typeId) }}
                          aria-hidden
                        />
                        <span className="object-graph__menu-name">{entry.typeName}</span>
                        <span className="object-graph__menu-count">{entry.items.length}</span>
                      </div>
                      {entry.items.map((group) => renderGroupRow(group, false))}
                    </div>
                  )
                )
              : null}
          </div>
        ) : null}
      </div>

      {/* Vertex's Layout menu: the button carries the menu's name, the current choice is checked inside. */}
      <div className="object-graph__menu-wrap" ref={layoutWrapRef}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => setLayoutOpen((v) => !v)}
          aria-expanded={layoutOpen}
          aria-haspopup="menu"
          aria-label={t('layoutMode')}
        >
          {t('graphLayout')}
          <ChevronDown size={13} aria-hidden />
        </button>
        {layoutOpen ? (
          <div className="object-graph__menu" role="menu">
            {LAYOUTS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                role="menuitemradio"
                aria-checked={layout === entry.value}
                className="object-graph__menu-item object-graph__menu-item--default"
                onClick={() => {
                  onLayout(entry.value as CanvasLayout);
                  setLayoutOpen(false);
                }}
              >
                <Check
                  size={13}
                  aria-hidden
                  className={layout === entry.value ? '' : 'object-graph__menu-check--off'}
                />
                {t(entry.labelKey)}
              </button>
            ))}
          </div>
        ) : null}
      </div>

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
