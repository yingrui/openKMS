import { ORDER_TOKENS, TOKEN_ORDERS, type ChartSpec } from './objectSetChartsModel';

/**
 * The exploration's charts and columns live in the URL, like its conditions and its sort.
 *
 * They were component state, which is why a private undo stack had to exist and why the browser's Back button did
 * nothing inside an exploration. An exploration is an addressable thing: everything that decides what it shows belongs
 * in the address.
 *
 * One chart per `c`, not one blob of them: `?c=product_type&c=premium_range&c=@Covered_Diseases/icd_code`.
 *
 * A chart's own settings follow its property, `~`-separated and **cut at the last one that was set** — so a plain
 * chart is just its property. It used to be a fixed eight-slot row joined by `;`, which made three plain charts read
 * `product_type~~~~~~~;premium_range~~~~~~~;…`: unreadable, fragile (`;` is a parameter separator to some proxies), and
 * it had a dead slot where `valueOrder` was meant to live — which is why that setting never survived a URL round trip.
 */
const FIELD_SEP = '~';
const LEGACY_CHART_SEP = ';';

/** One value per chart, trailing unset fields dropped. */
export function chartParams(specs: ChartSpec[]): string[] {
  return specs.map((spec) => {
    const fields = [
      spec.prop,
      spec.metric ?? '',
      spec.measure ?? '',
      spec.split ?? '',
      spec.buckets ? String(spec.buckets) : '',
      spec.order && spec.order !== 'count-desc' ? ORDER_TOKENS[spec.order] : '',
      spec.kind ?? '',
      spec.span ? String(spec.span) : '',
      spec.valueQuery ?? '',
    ];
    while (fields.length > 1 && fields[fields.length - 1] === '') fields.pop();
    return fields.join(FIELD_SEP);
  });
}

/** Reads repeated `c` params; a value that still carries `;` is an address written before the split. */
export function parseCharts(values: string[]): ChartSpec[] | null {
  const specs: ChartSpec[] = [];
  for (const value of values) {
    for (const entry of value.split(LEGACY_CHART_SEP)) {
      const [prop, metric, measure, split, buckets, order, kind, span, valueQuery] =
        entry.split(FIELD_SEP);
      if (!prop) continue;
      const spec: ChartSpec = { prop };
      if (metric) spec.metric = metric as ChartSpec['metric'];
      if (measure) spec.measure = measure;
      if (split) spec.split = split;
      if (buckets) spec.buckets = Number(buckets);
      if (order && TOKEN_ORDERS[order]) spec.order = TOKEN_ORDERS[order];
      if (kind) spec.kind = kind as ChartSpec['kind'];
      if (span) spec.span = Number(span) === 2 ? 2 : 1;
      if (valueQuery) spec.valueQuery = valueQuery;
      specs.push(spec);
    }
  }
  return specs.length > 0 ? specs : null;
}

export type Perspective = 'explore' | 'results';

export const PERSPECTIVES: Perspective[] = ['explore', 'results'];

/** Which view of the same object set is on screen. Absent means "whatever the type's layout says, else Explore". */
export function parsePerspective(value: string | null): Perspective | null {
  return value === 'explore' || value === 'results' ? value : null;
}

/**
 * `cols` is the Results table's columns, in order.
 *
 * Absent means "not chosen yet", which is what makes the type's own property list the default; present but empty
 * means the reader hid every column, which the table says out loud rather than silently reverting to all of them.
 */
export function formatColumns(columns: string[]): string {
  return columns.join(',');
}

export function parseColumns(value: string | null): string[] | null {
  if (value === null) return null;
  return value.split(',').filter(Boolean);
}

/**
 * A layout is what a URL opens with; a `c`/`cols` already present is the reader's — a shared link, or a chart added
 * after arriving. Re-seeding those is how an added chart used to vanish on the next render.
 */
export function seedMissing(
  params: URLSearchParams,
  charts: ChartSpec[],
  columns: string[],
  perspective?: Perspective | null
): void {
  if (params.get('c') === null && charts.length > 0) {
    for (const value of chartParams(charts)) params.append('c', value);
  }
  if (params.get('p') === null && perspective) params.set('p', perspective);
  /* Only a layout that names columns seeds them: `cols` absent means "show every property", and a layout that
     declares no table is not asking for a table with no columns. */
  if (params.get('cols') === null && columns.length > 0) params.set('cols', formatColumns(columns));
}

/**
 * The part of the URL the rows request depends on.
 *
 * Charts and columns live in the same URL, so reading `params.getAll('f')` directly makes a new array on every edit and
 * re-runs the rows request when the reader only unticked a column — which unmounted the table, closed its settings
 * panel, and made "hide this column" look like it had done nothing.
 */
export function rowsQueryKey(params: URLSearchParams): string {
  const query = new URLSearchParams();
  for (const value of params.getAll('f')) query.append('f', value);
  /* `p` decides how many rows are asked for and `ps` orders them: both change the request, so both are part of it. */
  for (const key of ['q', 'sort', 'p', 'ps'] as const) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  return query.toString();
}
