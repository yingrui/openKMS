import type { ExplorationResponse } from "../../data/explorationsApi";
import { formatFilter } from "./objectSetCondition";
import {
  chartKey,
  type ChartSettings,
  type ChartSpec,
} from "./objectSetChartsModel";
import { useChartOrder } from "./useChartOrder";

/**
 * What a reader does to the charts: add a condition from one, change one, reorder or remove them.
 *
 * Here rather than in the page because these are all "a chart was used", and every one of them ends in a filter
 * string or a chart identity — vocabulary the page should not be spelling out.
 */
export function useChartBoardActions({
  specs,
  setSpecs,
  filters,
  setFilters,
  allSaved,
  saved,
}: {
  specs: ChartSpec[];
  setSpecs: (next: ChartSpec[]) => void;
  filters: string[];
  setFilters: (next: string[]) => void;
  allSaved: ExplorationResponse[];
  saved: ExplorationResponse | null;
}) {
  const { moveChart } = useChartOrder(specs, setSpecs);

  const removeChart = (key: string) =>
    setSpecs(specs.filter((spec) => chartKey(spec) !== key));

  /** A setting that says nothing is not a setting: keep only the keys that were chosen. */
  const settings = (key: string, next: ChartSettings) => {
    const current = specs.find((spec) => chartKey(spec) === key);
    const cleaned: ChartSpec = { prop: current?.prop ?? key };
    if (next.metric && next.metric !== "count") {
      cleaned.metric = next.metric;
      if (next.measure) cleaned.measure = next.measure;
    }
    if (next.split) cleaned.split = next.split;
    setSpecs(specs.map((spec) => (chartKey(spec) === key ? cleaned : spec)));
  };

  return {
    removeChart,
    moveChart,
    settings,
    pick: (prop: string, value: string) =>
      setFilters([...filters, formatFilter(prop, "eq", value)]),
    /* One cell, two conditions — the cell means "this row *and* this column". */
    pickPair: (
      prop: string,
      value: string,
      splitProp: string,
      splitValue: string,
    ) =>
      setFilters([
        ...filters,
        formatFilter(prop, "eq", value),
        formatFilter(splitProp, "eq", splitValue),
      ]),
    /* An interval is two conditions: `>= from` and `< to`. One bar, one readable pair of chips. */
    pickRange: (prop: string, from: number, to: number) =>
      setFilters([
        ...filters,
        formatFilter(prop, "ge", String(from)),
        formatFilter(prop, "lt", String(to)),
      ]),
    /* A baseline is the same set of things measured differently: another type's conditions cannot apply. */
    explorations: allSaved.filter(
      (row) =>
        row.object_type_id === saved?.object_type_id && row.id !== saved?.id,
    ),
  };
}
