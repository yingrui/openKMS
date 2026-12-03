import type { ObjectInstanceResponse, PropertyDef } from '../../data/ontologyApi';
import type { CompareSet } from './useObjectSetCompare';
import { ObjectSetChartBoard } from './ObjectSetChartBoard';
import { ObjectSetResultsPreview } from './ObjectSetResultsPreview';
import type { ChartSpec } from './objectSetChartsModel';
import type { useChartBoardActions } from './useChartBoardActions';
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import type { ActionOutcome } from './useObjectSetOutcome';

/**
 * The Explore view: the charts that shape the set, and the rail of objects they are shaping.
 *
 * One screen answers both "what does this set look like" and "which objects are in it" — that pairing is the reason
 * this view is worth having at all. The rail is deliberately thin and read-mostly: it is a working surface (the
 * selection it makes is what an action runs on), not a second table.
 */
export function ExplorationExploreView({
  typeId,
  search,
  filters,
  total,
  specs,
  chartsReady,
  chartOptions,
  compareSet,
  onCompare,
  outcome,
  charts,
  instances,
  properties,
  displayProperty,
  columnHeaders,
  columnLabels,
  selected,
  onToggle,
  previewSort,
  onPreviewSort,
  onOpenObject,
  onViewAll,
  railOpen,
  onToggleRail,
}: {
  typeId: string;
  search: string;
  filters: string[];
  total: number | null;
  specs: ChartSpec[];
  chartsReady: boolean;
  chartOptions: { value: string; label: string }[];
  compareSet: CompareSet | null;
  onCompare: (next: string | null) => void;
  outcome: {
    result: ActionOutcome | null;
    dismiss: () => void;
    refreshKey: number;
    onLoaded: (charts: ObjectAggregateChart[]) => void;
  };
  charts: ReturnType<typeof useChartBoardActions>;
  instances: ObjectInstanceResponse[];
  properties: PropertyDef[];
  displayProperty: string | null;
  columnHeaders?: Record<string, string>;
  columnLabels?: Record<string, Record<string, string>>;
  selected: Set<string>;
  onToggle: (id: string) => void;
  previewSort: string;
  onPreviewSort: (next: string) => void;
  onOpenObject: (objectId: string) => void;
  onViewAll: () => void;
  /** The results rail can be put away; the charts then take the whole width. */
  railOpen: boolean;
  onToggleRail: () => void;
}) {
  return (
    <div className={`object-set-explore${railOpen ? '' : ' object-set-explore--solo'}`}>
      {/* The board is a fragment (an empty-state, the section header, the grid), so the two columns of this layout
          need it wrapped: as siblings of the rail it would take the rail's column. */}
      <div className="object-set-explore__charts">
      <ObjectSetChartBoard
        total={total}
        compareLabel={compareSet?.label ?? null}
        explorations={charts.explorations}
        onCompare={onCompare}
        outcome={outcome.result}
        onDismissOutcome={outcome.dismiss}
        typeId={typeId}
        search={search}
        filters={filters}
        chartSpecs={specs}
        chartsReady={chartsReady}
        chartOptions={chartOptions}
        chartLabels={Object.fromEntries(chartOptions.map((option) => [option.value, option.label]))}
        compare={compareSet ?? undefined}
        refreshKey={outcome.refreshKey}
        onLoaded={outcome.onLoaded}
        onSettings={charts.settings}
        onPick={charts.pick}
        onPickPair={charts.pickPair}
        onPickRange={charts.pickRange}
        onRemove={charts.removeChart}
        onMove={charts.moveChart}
        railOpen={railOpen}
        onToggleRail={onToggleRail}
      />
      </div>
      {railOpen ? (
      <ObjectSetResultsPreview
        instances={instances}
        total={total}
        properties={properties}
        displayProperty={displayProperty}
        sort={previewSort}
        onSort={onPreviewSort}
        headers={columnHeaders}
        labels={columnLabels}
        selected={selected}
        onToggle={onToggle}
        onOpen={onOpenObject}
        onViewAll={onViewAll}
      />
      ) : null}
    </div>
  );
}
