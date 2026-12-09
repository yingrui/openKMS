/**
 * Platform identity on the object graph, as opposed to a configurable schema property.
 *
 * `__rid` is the platform's own handle on a node (Explorer / Action-managed objects); `id` is the
 * legacy name for the same thing. Neither may be authored by hand in the Manager's property form.
 *
 * Kept here rather than with the Manager's form model because **both** products need the rule:
 * the Manager refuses to let you type the name, and the Explorer shows the value. Sharing it is
 * what keeps the two from drifting apart.
 */

/** Platform identity on Neo4j / Explorer — not a configurable schema property. */
export const SYSTEM_RID_PROPERTY_NAME = '__rid';

/** True for names that must not appear in a Manager property configuration. */
export function isReservedPropertyName(name: string): boolean {
  const n = name.trim();
  return n === SYSTEM_RID_PROPERTY_NAME || n === 'id';
}
