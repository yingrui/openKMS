import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import ForceGraph2D, { type ForceGraphMethods } from 'react-force-graph-2d';
import type { GraphNodeRecord, GraphSnapshot } from './objectGraphModel';
import { fitLabel } from '../neighborhoodLayout';
import { fitGraph } from './graphView';
import { LINK_CURVATURE, linkCurvature } from './objectGraphModel';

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
  const graphData = useMemo(() => {
    const links = Object.values(graph.edges).map((edge) => ({
      ...edge,
      __curvature: 0,
    }));
    /* One link is drawn straight; links between the same pair (in either direction) fan out so none hides another. */
    const byPair = new Map<string, typeof links>();
    for (const link of links) {
      const key = [link.source, link.target].sort().join('|');
      const group = byPair.get(key);
      if (group) group.push(link);
      else byPair.set(key, [link]);
    }
    for (const group of byPair.values()) {
      group.forEach((link, index) => {
        link.__curvature = linkCurvature(index, group.length, link.source > link.target);
      });
    }
    return { nodes: Object.values(graph.nodes), links };
  }, [graph]);

  /* Default forces leave 26 nodes in a clump: push them apart and give the links room for their labels. */
  useEffect(() => {
    const g = graphRef.current;
    if (!g) return;
    const count = graphData.nodes.length;
    const charge = g.d3Force('charge');
    if (charge && typeof charge.strength === 'function') charge.strength(-420);
    const link = g.d3Force('link');
    /* A hub with 25 leaves needs a ring wide enough for 25 label chips — the distance grows with the node count. */
    if (link && typeof link.distance === 'function') link.distance(100 + Math.min(220, count * 9));
  }, [graphData, graphRef]);

  const drawNode = (raw: unknown, ctx: CanvasRenderingContext2D, globalScale: number) => {
    const node = raw as RenderNode;
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    /* Sizes live in graph units (so zooming scales them), with a floor that keeps labels ~12px when zoomed out. */
    const inv = 1 / globalScale;
    const fontPx = Math.max(10, 12 * inv);
    const sq = Math.max(26, fontPx * 2);
    const gap = fontPx * 0.3;
    const chipH = fontPx + 6;
    const pad = fontPx * 0.4;
    ctx.font = `${fontPx}px system-ui, sans-serif`;
    const text = fitLabel(node.label, 24);
    const chipW = Math.max(sq, ctx.measureText(text).width + fontPx);
    const blockW = Math.max(sq, chipW);
    const totalH = sq + gap + chipH;
    const top = y - totalH / 2;
    node.__hit = { x: x - blockW / 2 - pad, y: top - pad, w: blockW + pad * 2, h: totalH + pad * 2 };

    if (selected.has(node.key)) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = theme.accent;
      roundRect(ctx, x - blockW / 2 - pad, top - pad, blockW + pad * 2, totalH + pad * 2, fontPx * 0.5);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = Math.max(1, fontPx * 0.12);
      roundRect(ctx, x - blockW / 2 - pad, top - pad, blockW + pad * 2, totalH + pad * 2, fontPx * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    const sqX = x - sq / 2;
    ctx.fillStyle = colorForType(node.typeId);
    roundRect(ctx, sqX, top, sq, sq, fontPx * 0.4);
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
      ctx.arc(sqX + sq, top, fontPx * 0.28, 0, 2 * Math.PI);
      ctx.fillStyle = theme.accent;
      ctx.fill();
      ctx.lineWidth = Math.max(1, fontPx * 0.1);
      ctx.strokeStyle = theme.chipFill;
      ctx.stroke();
    }

    const chipY = top + sq + gap;
    ctx.fillStyle = theme.chipFill;
    ctx.strokeStyle = theme.chipBorder;
    ctx.lineWidth = Math.max(1, fontPx * 0.08);
    roundRect(ctx, x - chipW / 2, chipY, chipW, chipH, fontPx * 0.33);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = theme.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, chipY + chipH / 2);
  };

  const drawLinkLabel = (raw: unknown, ctx: CanvasRenderingContext2D, globalScale: number) => {
    const link = raw as {
      name?: string;
      source?: unknown;
      target?: unknown;
      __controlPoints?: number[] | null;
    };
    if (!link.name) return;
    const source = link.source as RenderNode | undefined;
    const target = link.target as RenderNode | undefined;
    if (!source || !target || typeof source !== 'object' || typeof target !== 'object') return;
    const sx = source.x ?? 0;
    const sy = source.y ?? 0;
    const tx = target.x ?? 0;
    const ty = target.y ?? 0;
    /* force-graph bends a curved link with one control point; the pill sits at the bezier's midpoint (t = 0.5),
       not at the straight line's midpoint — otherwise it floats off the curve. */
    const cp = link.__controlPoints;
    const x = cp && cp.length === 2 ? 0.25 * sx + 0.5 * cp[0] + 0.25 * tx : (sx + tx) / 2;
    const y = cp && cp.length === 2 ? 0.25 * sy + 0.5 * cp[1] + 0.25 * ty : (sy + ty) / 2;
    const inv = 1 / globalScale;
    const fontPx = Math.max(9, 11 * inv);
    ctx.font = `${fontPx}px system-ui, sans-serif`;
    const text = fitLabel(link.name, 20);
    const w = ctx.measureText(text).width + fontPx;
    const h = fontPx + fontPx * 0.5;
    ctx.fillStyle = theme.chipFill;
    ctx.strokeStyle = theme.chipBorder;
    ctx.lineWidth = Math.max(1, fontPx * 0.08);
    roundRect(ctx, x - w / 2, y - h / 2, w, h, fontPx * 0.33);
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
        nodeId="key"
        dagMode={layout || undefined}
        maxZoom={1.6}
        d3AlphaMin={0.01}
        cooldownTime={6000}
        dagLevelDistance={layout ? 130 : undefined}
        backgroundColor={theme.background}
        onNodeClick={(node, event) => {
          onSelectNode(node as unknown as GraphNodeRecord, event.ctrlKey || event.metaKey || event.shiftKey);
        }}
        onBackgroundClick={() => {
          onBackgroundClick?.();
          onClearSelection();
        }}
        onEngineStop={() => fitGraph(graphRef.current, showEmpty)}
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
        linkCurvature={(link) =>
          (link as unknown as { __curvature?: number }).__curvature ?? LINK_CURVATURE
        }
        linkDirectionalArrowLength={5}
        linkDirectionalArrowRelPos={1}
        linkDirectionalArrowColor={() => theme.edge}
        linkCanvasObjectMode={() => 'after'}
        linkCanvasObject={(link, ctx, globalScale) => drawLinkLabel(link, ctx, globalScale)}
      />
    </div>
  );
}
