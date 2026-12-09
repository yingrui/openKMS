import type { ExplorationResponse } from '../../data/explorationsApi';
import { layoutColumns, type ChartSpec } from './objectSetChartsModel';
import type { ColumnWidths } from './columnLayout';

export interface ExplorationLayoutOnScreen {
  charts: ChartSpec[];
  columns: string[];
  sorts: { prop: string; desc?: boolean }[];
  widths: ColumnWidths;
  frozen: number;
  wrap: boolean;
  /** The baseline the charts are compared against, when one is on screen. */
  compare?: string;
}

/**
 * The parts of a layout two views must agree on to be "the same view".
 *
 * Which perspective is on screen is not one of them: switching to Results to read rows is navigation, even though the
 * layout remembers which view a later visit should open on.
 */
const comparable = (layout: ExplorationLayoutOnScreen) =>
  JSON.stringify({
    charts: layout.charts.map((chart) => [chart.prop, chart.metric, chart.measure, chart.split]),
    columns: layout.columns,
    sorts: layout.sorts.map((term) => [term.prop, Boolean(term.desc)]),
    widths: Object.entries(layout.widths).sort(([a], [b]) => a.localeCompare(b)),
    frozen: layout.frozen,
    wrap: layout.wrap,
    compare: layout.compare ?? '',
  });

/**
 * Whether what is on screen differs from what the exploration has stored.
 *
 * Charts, columns, sorts and the column drawing all live in the address, so a reader's change survives a reload — but an
 * exploration opened again from the menu starts from its stored layout, and a change that was never saved is gone. The
 * page used to say nothing about that; this is the answer, shown as a chip next to Save.
 */
export function hasUnsavedLayout(
  saved: ExplorationResponse | null,
  onScreen: ExplorationLayoutOnScreen
): boolean {
  if (!saved) return false;
  const stored = saved.layout ?? {};
  return (
    comparable(onScreen) !==
    comparable({
      charts: (stored.charts as ChartSpec[] | undefined) ?? [],
      columns: layoutColumns(stored),
      sorts: (stored.sorts as { prop: string; desc?: boolean }[] | undefined) ?? [],
      widths: (stored.widths as ColumnWidths | undefined) ?? {},
      frozen: typeof stored.frozen === 'number' ? stored.frozen : 0,
      wrap: stored.wrap === true,
      compare: typeof stored.compare === 'string' ? stored.compare : '',
    })
  );
}
