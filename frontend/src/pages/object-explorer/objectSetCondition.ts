/** The condition vocabulary the object-set URL carries: `f=<prop>:<op>:<value>`. */

/** Operators the API accepts; `in` takes a comma-separated list, the two null tests take nothing. */
export const FILTER_OPS = [
  'eq',
  'ne',
  'contains',
  'in',
  'gt',
  'ge',
  'lt',
  'le',
  'is_null',
  'is_not_null',
] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

/** The operators that carry no value: "has a value" and "is empty" are complete conditions on their own. */
export const VALUELESS_OPS: FilterOp[] = ['is_null', 'is_not_null'];

/** The operators a reader types a value for, rather than picking it from a list — a range has no list. */
export const TYPED_OPS: FilterOp[] = ['gt', 'ge', 'lt', 'le'];

export function formatFilter(prop: string, op: FilterOp, value: string): string {
  if (VALUELESS_OPS.includes(op)) return `${prop}:${op}`;
  return `${prop}:${op}:${value}`;
}

/**
 * One condition from what the builder holds.
 *
 * Several picked values are one `in` rather than several `eq` conditions: `tier in gold,silver` is what the reader
 * meant, and two `eq` chips would be an impossible AND. A single pick stays readable (`tier eq gold`), which is also
 * what a chart click produces.
 */
export function conditionFor(
  prop: string,
  op: FilterOp,
  values: string[],
  text: string
): string {
  if (VALUELESS_OPS.includes(op)) return formatFilter(prop, op, '');
  if (values.length > 1) return formatFilter(prop, 'in', values.join(','));
  if (values.length === 1) return formatFilter(prop, op, values[0]);
  return formatFilter(prop, op, text.trim());
}

/**
 * `<prop>:<op>:<value>` → its parts, or null when the text is not a condition we wrote.
 *
 * A null test is written without a value (`amount:is_null`); demanding a trailing colon for it would be noise on a
 * condition that already says everything.
 */
export function parseFilterText(
  text: string
): { prop: string; op: string; value: string } | null {
  const [prop, op, ...rest] = text.split(':');
  if (!prop || !op) return null;
  if (rest.length === 0) {
    return VALUELESS_OPS.includes(op as FilterOp) ? { prop, op, value: '' } : null;
  }
  return { prop, op, value: rest.join(':') };
}
