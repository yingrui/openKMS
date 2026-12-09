/**
 * The two addresses an exploration has, and the reason they are two.
 *
 * An exploration of a *type* and a *saved* exploration are different subjects: one is "this type's objects", the other
 * is "a named view with its own conditions and layout". Encoding the second as `?saved=` on the first made a single
 * address name both, so the two ids could disagree (and did — another type's layout applied to this one's rows), and
 * dropping the query string silently changed the subject.
 *
 * One subject per address: a type has an id in the path, a saved exploration has its own path segment and the row says
 * which type it is.
 */
const BASE = '/object-explorer/explorations';

export function explorationTypePath(typeId: string): string {
  return `${BASE}/${typeId}`;
}

export function savedExplorationPath(savedId: string): string {
  return `${BASE}/saved/${savedId}`;
}
