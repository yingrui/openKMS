import type { ExplorationResponse } from "../../data/explorationsApi";
import { formatFilter } from "./objectSetCondition";
import {
  chartKey,
  cleanChartSpec,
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
  typeId,
}: {
  specs: ChartSpec[];
  setSpecs: (next: ChartSpec[]) => void;
  filters: string[];
  setFilters: (next: string[]) => void;
  allSaved: ExplorationResponse[];
  saved: ExplorationResponse | null;
  /** The type on screen: a baseline has to be the same kind of thing, saved or not. */
  typeId: string | null;
}) {
  const { moveChart } = useChartOrder(specs, setSpecs);

  const removeChart = (key: string) =>
    setSpecs(specs.filter((spec) => chartKey(spec) !== key));

  /** A setting that says nothing is not a setting: `cleanChartSpec` keeps every key that was chosen. */
  const settings = (key: string, next: ChartSettings) => {
    const current = specs.find((spec) => chartKey(spec) === key);
    const cleaned = cleanChartSpec(current?.prop ?? key, next);
    setSpecs(specs.map((spec) => (chartKey(spec) === key ? cleaned : spec)));
  };

  return {
    removeChart,
    moveChart,
    settings,
    /**
     * A click means "this value" — or, with the modifier held, "this value too".
     *
     * Holding ⌘/ctrl extends the property's `in` condition instead of adding a second one: `tier 包含 A,B` is one
     * condition a reader can read and remove, while two `eq` chips would be an impossible AND. `mode` is the
     * keep/exclude choice from the board; extending only makes sense for keep, so an exclusion stays single.
     */
    pick: (prop: string, value: string, mode: "keep" | "exclude" = "keep", extend = false) => {
      if (extend && mode === "keep") {
        const prefix = `${prop}:in:`;
        const existing = filters.find((filter) => filter.startsWith(prefix));
        if (existing) {
          const values = new Set(existing.slice(prefix.length).split(",").filter(Boolean));
          values.add(value);
          return setFilters([
            ...filters.filter((filter) => !filter.startsWith(prefix)),
            formatFilter(prop, "in", [...values].join(",")),
          ]);
        }
        return setFilters([...filters, formatFilter(prop, "in", value)]);
      }
      setFilters([...filters, formatFilter(prop, mode === "exclude" ? "ne" : "eq", value)]);
    },
    /* One cell, two conditions — the cell means "this row *and* this column". */
    pickPair: (
      prop: string,
      value: string,
      splitProp: string,
      splitValue: string,
      mode: "keep" | "exclude" = "keep",
    ) => {
      const op = mode === "exclude" ? "ne" : "eq";
      setFilters([
        ...filters,
        formatFilter(prop, op, value),
        formatFilter(splitProp, op, splitValue),
      ]);
    },
    /* An interval is two conditions: `>= from` and `< to`. One bar, one readable pair of chips. */
    pickRange: (prop: string, from: number, to: number) =>
      setFilters([
        ...filters,
        formatFilter(prop, "ge", String(from)),
        formatFilter(prop, "lt", String(to)),
      ]),
    /* A baseline is the same set of things measured differently: another type's conditions cannot apply. Keyed by the
       type on screen, not by the saved row's: on a type's own exploration there is no row, and the menu offered
       nothing but "everyone". */
    explorations: allSaved.filter(
      (row) => row.object_type_id === typeId && row.id !== saved?.id
    ),
  };
}
