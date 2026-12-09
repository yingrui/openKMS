/**
 * The comparison target as it travels in the address (`?vs=`).
 *
 * Three shapes: nothing (no comparison), `all` (every object of the type), a saved exploration's id, or — the documented
 * "create a new set of objects for comparison" — a set written on the spot. The custom form is prefixed `c:` and each
 * condition is URL-encoded, joined by `;`: a condition is `<prop>:<op>:<value>` and a value may hold a colon, so encoding
 * is what keeps the parts apart (it also escapes a `;` inside a value).
 */
const CUSTOM = 'c:';

export function formatCustomCompare(filters: string[]): string {
  return CUSTOM + filters.map((filter) => encodeURIComponent(filter)).join(';');
}

/** The conditions of a set written on the spot, or null for any other target. */
export function parseCustomCompare(target: string): string[] | null {
  if (!target.startsWith(CUSTOM)) return null;
  const body = target.slice(CUSTOM.length);
  return body
    .split(';')
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
}
