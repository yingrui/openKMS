/**
 * Tab order for the wiki workspace — stable, which is the whole point.
 *
 * It used to be "most recently opened on the left, the active one pinned to the right": clicking a tab moved it away
 * from the pointer and slid every neighbour left, so the tab you were about to click was no longer there. A tab bar
 * the reader cannot aim at is a bug, not a preference: order is opening order, and the active tab is shown by style.
 */

export const GRAPH_KEY = 'graph';

export function tabKeyForPage(pageId: string): string {
  return `page:${pageId}`;
}

/** Page tabs left → right, in the order they were opened. Graph is rendered separately and stays first. */
export function pageTabKeys(openOrder: string[]): string[] {
  return openOrder.filter((key) => key.startsWith('page:'));
}

/** Opening an already-open page does not move its tab. */
export function withOpenTab(openOrder: string[], key: string): string[] {
  return openOrder.includes(key) ? openOrder : [...openOrder, key];
}

/**
 * Which tab to show after closing one: the tab that takes its place, else the one before it, else Graph.
 * `openOrder` is the state *after* removal.
 */
export function tabAfterClose(openOrder: string[], closedIndex: number): string {
  if (!openOrder.length) return GRAPH_KEY;
  const samePosition = openOrder[Math.min(closedIndex, openOrder.length - 1)];
  return samePosition ?? GRAPH_KEY;
}
