import type { ChartSpec } from './objectSetChartsModel';

/**
 * The exploration's charts and columns live in the URL, like its conditions and its sort.
 *
 * They were component state, which is why a private undo stack had to exist and why the browser's Back button did
 * nothing inside an exploration. An exploration is an addressable thing: everything that decides what it shows belongs
 * in the address.
 *
 * `c=name~avg~kpis.fill_rate;algorithm_id` — charts separated by `;`, a chart's fields by `~`
 * (`prop`, `metric`, `measure`, `split`, `buckets`), empty fields left empty.
 */
const CHART_SEP = ';';
const FIELD_SEP = '~';

export function formatCharts(specs: ChartSpec[]): string {
  return specs
    .map((spec) =>
      [
        spec.prop,
        spec.metric ?? '',
        spec.measure ?? '',
        spec.split ?? '',
        spec.buckets ? String(spec.buckets) : '',
        '',
        spec.kind ?? '',
        spec.span ? String(spec.span) : '',
      ].join(FIELD_SEP)
    )
    .join(CHART_SEP);
}

export function parseCharts(value: string | null): ChartSpec[] | null {
  if (value === null) return null;
  const specs = value
    .split(CHART_SEP)
    .map((entry) => entry.split(FIELD_SEP))
    .filter((fields) => fields[0])
    .map(([prop, metric, measure, split, buckets, , kind, span]) => {
      const spec: ChartSpec = { prop: prop as string };
      if (metric) spec.metric = metric as ChartSpec['metric'];
      if (measure) spec.measure = measure;
      if (split) spec.split = split;
      if (buckets) spec.buckets = Number(buckets);
      if (kind) spec.kind = kind as ChartSpec['kind'];
      if (span) spec.span = Number(span) === 2 ? 2 : 1;
      /* `kind` rides in the metric slot's tail: `prop~metric~measure~split~buckets~valueOrder~kind`. */
      return spec;
    });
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
  if (params.get('c') === null && charts.length > 0) params.set('c', formatCharts(charts));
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
