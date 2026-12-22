import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ForceGraphMethods } from 'react-force-graph-2d';
import { fitGraph } from './graphView';

describe('fitting the canvas', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fits the drawing to the viewport and leaves a sane zoom alone', () => {
    vi.useFakeTimers();
    const graph = {
      zoomToFit: vi.fn(),
      zoom: vi.fn().mockReturnValue(1),
    } as unknown as ForceGraphMethods;
    fitGraph(graph);
    expect(graph.zoomToFit).toHaveBeenCalledWith(400, 60);
    vi.advanceTimersByTime(500);
    expect(graph.zoom).toHaveBeenCalled();
    expect((graph.zoom as unknown as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });

  it('caps the zoom a single node would otherwise be blown up to', () => {
    vi.useFakeTimers();
    const graph = {
      zoomToFit: vi.fn(),
      zoom: vi.fn().mockReturnValue(4),
    } as unknown as ForceGraphMethods;
    fitGraph(graph);
    vi.advanceTimersByTime(500);
    expect(graph.zoom).toHaveBeenLastCalledWith(1.2, 200);
  });

  it('does nothing on an empty canvas or without a graph', () => {
    vi.useFakeTimers();
    const graph = {
      zoomToFit: vi.fn(),
      zoom: vi.fn(),
    } as unknown as ForceGraphMethods;
    fitGraph(graph, true);
    fitGraph(undefined);
    vi.advanceTimersByTime(500);
    expect(graph.zoomToFit).not.toHaveBeenCalled();
  });
});
