import type { PropertyDef } from '../../data/ontologyApi';
import { ObjectSetFilters } from './ObjectSetFilters';
import { ObjectSetToolbar, type PivotOption } from './ObjectSetToolbar';
import type { Perspective } from './objectSetUrl';

/**
 * The exploration's control strip: take a change back, search, pivot, add a chart, switch view — and the conditions.
 *
 * One component because they are one strip: the toolbar acts on the set, the chips say what the set is, and a page
 * that owns an exploration should not be assembling either.
 */
export function ExplorationControls({
  search,
  onSearch,
  pivots,
  canPivot,
  pivotBlockedReason,
  onPivot,
  history,
  addable,
  onAddChart,
  perspective,
  onPerspective,
  railOpen,
  onToggleRail,
  filters,
  properties,
  options,
  labels,
  onFilters,
  rowsError,
}: {
  search: string;
  onSearch: (next: string) => void;
  pivots: PivotOption[];
  canPivot: boolean;
  pivotBlockedReason: string;
  onPivot: (targetTypeId: string, link: string) => void;
  history: { canUndo: boolean; canRedo: boolean; undo: () => void; redo: () => void };
  addable: { value: string; label: string }[];
  onAddChart: (prop: string) => void;
  perspective: Perspective;
  onPerspective: (next: Perspective) => void;
  /** The results rail: its collapse button lives on the rail, and this is the way back once it is gone. */
  railOpen: boolean;
  onToggleRail: () => void;
  filters: string[];
  properties: PropertyDef[];
  options: { value: string; label: string }[];
  labels: Record<string, string>;
  onFilters: (next: string[]) => void;
  rowsError: string | null;
}) {
  return (
    <>
      <ObjectSetToolbar
        search={search}
        onSearch={onSearch}
        pivots={pivots}
        canPivot={canPivot}
        pivotBlockedReason={pivotBlockedReason}
        onPivot={onPivot}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={history.undo}
        onRedo={history.redo}
        addable={addable}
        onAddChart={onAddChart}
        perspective={perspective}
        onPerspective={onPerspective}
        railOpen={railOpen}
        onToggleRail={onToggleRail}
      />
      <ObjectSetFilters
        filters={filters}
        properties={properties}
        /* Linked properties are offerable too: `@link/prop` is a legal condition ("方案 · 周期 等于 …"). */
        options={options}
        labels={labels}
        onChange={onFilters}
      />
      {rowsError ? <p className="object-set-refusal">{rowsError}</p> : null}
    </>
  );
}
