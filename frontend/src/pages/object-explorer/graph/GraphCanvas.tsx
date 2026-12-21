import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import ForceGraph2D, { type ForceGraphMethods } from 'react-force-graph-2d';
import type { GraphNodeRecord, GraphSnapshot } from './objectGraphModel';
import { fitLabel } from '../neighborhoodLayout';

export type CanvasLayout = '' | 'lr' | 'rl' | 'td' | 'bu' | 'radialout' | 'radialin';

type RenderNode = GraphNodeRecord & {
  x?: number;
  y?: number;
  __hit?: { x: number; y: number; w: number; h: number };
};

/* lucide `Box` — the same icon the Object Explorer's Object Type card shows (ObjectsList.tsx). */
const BOX_PATHS = [
  'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z',
  'm3.3 7 8.7 5 8.7-5',
  'M12 22V12',
];
let boxPaths: Path2D[] | null = null;
function boxIconPaths(): Path2D[] {
  if (!boxPaths) boxPaths = BOX_PATHS.map((d) => new Path2D(d));
  return boxPaths;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}

/**
 * The drawing surface: object instances as type-coloured squares with a label chip, links as curved arrows with
 * their name on a pill at the midpoint. Selection is a light accent wash behind the whole node.
 */
export function GraphCanvas({
  graph,
  selected,
  layout,
  colorForType,
  graphRef,
  onSelectNode,
  onClearSelection,
  onBackgroundClick,
}: {
  graph: GraphSnapshot;
  selected: Set<string>;
  layout: CanvasLayout;
  colorForType: (typeId: string) => string;
  graphRef: RefObject<ForceGraphMethods | undefined>;
  onSelectNode: (node: GraphNodeRecord, additive: boolean) => void;
  onClearSelection: () => void;
  onBackgroundClick?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  /* A canvas cannot resolve `var(--…)`, so the theme tokens are read once and re-read when `data-theme` changes. */
  const readColors = useCallback(() => {
    const style = getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    return {
      background: read('--color-bg-elevated', '#ffffff'),
      chipFill: read('--color-bg-elevated', '#ffffff'),
      chipBorder: read('--color-border', '#e2e8f0'),
      text: read('--color-text', '#0f172a'),
      muted: read('--color-text-muted', '#64748b'),
      accent: read('--color-accent', '#0d9488'),
      edge: read('--color-border-strong', '#94a3b8'),
    };
  }, []);
  const [theme, setTheme] = useState(readColors);
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(readColors());
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    sync();
    return () => observer.disconnect();
  }, [readColors]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setSize({ width: Math.round(width), height: Math.round(height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Node records keep their object identity across snapshots (the model copies only the maps, not the records), so
     d3-force keeps their positions and an added node does not reset the layout. */
  const graphData = useMemo(
    () => ({
      nodes: Object.values(graph.nodes),
      links: Object.values(graph.edges).map((edge) => ({ ...edge })),
    }),
    [graph]
  );

  const drawNode = (raw: unknown, ctx: CanvasRenderingContext2D, globalScale: number) => {
    const node = raw as RenderNode;
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const s = 1 / globalScale;
    const sq = 26 * s;
    const gap = 4 * s;
    const chipH = 18 * s;
    const fontPx = Math.max(10, 12 * s);
    ctx.font = `${fontPx}px system-ui, sans-serif`;
    const text = fitLabel(node.label, 24);
    const chipW = Math.max(sq, ctx.measureText(text).width + 12 * s);
    const blockW = Math.max(sq, chipW);
    const totalH = sq + gap + chipH;
    const top = y - totalH / 2;
    const pad = 5 * s;
    node.__hit = { x: x - blockW / 2 - pad, y: top - pad, w: blockW + pad * 2, h: totalH + pad * 2 };

    if (selected.has(node.key)) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = theme.accent;
      roundRect(ctx, x - blockW / 2 - pad, top - pad, blockW + pad * 2, totalH + pad * 2, 6 * s);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 1.5 * s;
      roundRect(ctx, x - blockW / 2 - pad, top - pad, blockW + pad * 2, totalH + pad * 2, 6 * s);
      ctx.stroke();
      ctx.restore();
    }

    const sqX = x - sq / 2;
    ctx.fillStyle = colorForType(node.typeId);
    roundRect(ctx, sqX, top, sq, sq, 5 * s);
    ctx.fill();

    const iconSize = sq * 0.62;
    const iconScale = iconSize / 24;
    ctx.save();
    ctx.translate(sqX + (sq - iconSize) / 2, top + (sq - iconSize) / 2);
    ctx.scale(iconScale, iconScale);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const path of boxIconPaths()) ctx.stroke(path);
    ctx.restore();

    const derived = node.data ? Object.keys(node.data).some((k) => k.endsWith('__derived')) : false;
    if (derived) {
      ctx.beginPath();
      ctx.arc(sqX + sq, top, 3.4 * s, 0, 2 * Math.PI);
      ctx.fillStyle = theme.accent;
      ctx.fill();
      ctx.lineWidth = 1 * s;
      ctx.strokeStyle = theme.chipFill;
      ctx.stroke();
    }

    const chipY = top + sq + gap;
    ctx.fillStyle = theme.chipFill;
    ctx.strokeStyle = theme.chipBorder;
    ctx.lineWidth = 1 * s;
    roundRect(ctx, x - chipW / 2, chipY, chipW, chipH, 4 * s);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, chipY + chipH / 2);
  };

  const drawLinkLabel = (raw: unknown, ctx: CanvasRenderingContext2D, globalScale: number) => {
    const link = raw as { name?: string; source?: unknown; target?: unknown };
    if (!link.name) return;
    const source = link.source as RenderNode | undefined;
    const target = link.target as RenderNode | undefined;
    if (!source || !target || typeof source !== 'object' || typeof target !== 'object') return;
    const x = ((source.x ?? 0) + (target.x ?? 0)) / 2;
    const y = ((source.y ?? 0) + (target.y ?? 0)) / 2;
    const s = 1 / globalScale;
    const fontPx = Math.max(9, 11 * s);
    ctx.font = `${fontPx}px system-ui, sans-serif`;
    const text = fitLabel(link.name, 20);
    const w = ctx.measureText(text).width + 10 * s;
    const h = fontPx + 6 * s;
    ctx.fillStyle = theme.chipFill;
    ctx.strokeStyle = theme.chipBorder;
    ctx.lineWidth = 1 * s;
    roundRect(ctx, x - w / 2, y - h / 2, w, h, 4 * s);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  };

  const showEmpty = graphData.nodes.length === 0;

  return (
    <div ref={containerRef} className="object-graph__canvas">
      <ForceGraph2D
        ref={graphRef}
        graphData={graphData}
        width={size.width || undefined}
        height={size.height || undefined}
        dagMode={layout || undefined}
        dagLevelDistance={layout ? 130 : undefined}
        backgroundColor={theme.background}
        onNodeClick={(node, event) => {
          onSelectNode(node as unknown as GraphNodeRecord, event.ctrlKey || event.metaKey || event.shiftKey);
        }}
        onBackgroundClick={() => {
          onBackgroundClick?.();
          onClearSelection();
        }}
        onEngineStop={() => {
          const g = graphRef.current;
          if (g && typeof g.zoomToFit === 'function' && !showEmpty) g.zoomToFit(400, 60);
        }}
        nodeLabel={(node) => (node as RenderNode).label}
        nodeCanvasObject={(node, ctx, globalScale) => drawNode(node, ctx, globalScale)}
        nodePointerAreaPaint={(node, color, ctx) => {
          const hit = (node as RenderNode).__hit;
          if (!hit) return;
          ctx.fillStyle = color;
          ctx.fillRect(hit.x, hit.y, hit.w, hit.h);
        }}
        linkColor={() => theme.edge}
        linkWidth={1}
        linkCurvature={0.15}
        linkDirectionalArrowLength={5}
        linkDirectionalArrowRelPos={1}
        linkDirectionalArrowColor={() => theme.edge}
        linkCanvasObjectMode={() => 'after'}
        linkCanvasObject={(link, ctx, globalScale) => drawLinkLabel(link, ctx, globalScale)}
      />
    </div>
  );
}
