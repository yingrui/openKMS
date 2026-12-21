import type { ForceGraphMethods } from 'react-force-graph-2d';

/** The most a fit may zoom in — one node has no spread, and fitting it would blow the drawing up. */
const MAX_FIT_ZOOM = 1.2;

/** Fit the drawing to the viewport, then cap the zoom. */
export function fitGraph(graph: ForceGraphMethods | undefined, skip = false) {
  if (!graph || skip) return;
  graph.zoomToFit(400, 60);
  window.setTimeout(() => {
    const zoom = graph.zoom();
    if (typeof zoom === 'number' && zoom > MAX_FIT_ZOOM) graph.zoom(MAX_FIT_ZOOM, 200);
  }, 430);
}
