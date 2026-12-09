import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  type DomainContextObjectAssociationRef,
  type DomainContextObjectRef,
} from "../../data/externalServicesApi";
import "./domain-services.scss";

type Point = { x: number; y: number };

type BoxLayout = {
  id: string;
  object: DomainContextObjectRef;
  cx: number;
  cy: number;
  w: number;
  h: number;
};

type DrawnEdge = {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  label: string;
  /** Where the label sits — staggered along the edge so parallel labels never stack. */
  labelX: number;
  labelY: number;
};

const BOX_H = 48;
const BOX_MIN_W = 132;
const BOX_MAX_W = 184;
const ROOT_EXTRA = 16;
const GAP_X_MIN = 28;
const PAD = 32;

function boxWidth(name: string): number {
  return Math.min(BOX_MAX_W, Math.max(BOX_MIN_W, [...name].length * 10 + 36));
}

function boxHeight(isRoot: boolean): number {
  return BOX_H + (isRoot ? ROOT_EXTRA : 0);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

type SimNode = {
  id: string;
  w: number;
  h: number;
  x: number;
  y: number;
};

/**
 * Layout for the interior domain model.
 *
 * A layered (Sugiyama) layout was tried first and crossed almost every edge: the
 * common shape here is three roots pointing at five dependents, i.e. nearly a complete
 * bipartite graph, where *any* two-band arrangement crosses. A deterministic force
 * layout (ring start, no randomness) settles those into a compact cluster instead, and
 * a rectangle pass guarantees the boxes never overlap.
 */
function layeredCenters(
  objects: DomainContextObjectRef[],
  associations: DomainContextObjectAssociationRef[],
  width: number,
  targetHeight: number,
): { positions: Map<string, Point> } {
  const positions = new Map<string, Point>();
  if (objects.length === 0) return { positions };

  const nodes: SimNode[] = objects.map((o, i) => {
    const angle = (2 * Math.PI * i) / objects.length - Math.PI / 2;
    const radius = Math.min(width, targetHeight) * 0.28;
    return {
      id: o.id,
      w: boxWidth(o.name),
      h: boxHeight(Boolean(o.is_root)),
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    };
  });
  const indexOf = new Map(nodes.map((n, i) => [n.id, i]));
  const links: [number, number][] = [];
  for (const a of associations) {
    if (a.from_object_id === a.to_object_id) continue;
    const from = indexOf.get(a.from_object_id);
    const to = indexOf.get(a.to_object_id);
    if (from === undefined || to === undefined) continue;
    links.push([from, to]);
  }

  const LINK = 180;
  const REPULSE = LINK * LINK;

  for (let step = 0; step < 420; step += 1) {
    const alpha = 1 - step / 420;
    // Repulsion: every pair pushes apart, so unrelated objects do not clump.
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const d2 = Math.max(400, dx * dx + dy * dy);
        const d = Math.sqrt(d2);
        const push = (REPULSE / d2) * alpha;
        nodes[i].x -= (dx / d) * push;
        nodes[i].y -= (dy / d) * push;
        nodes[j].x += (dx / d) * push;
        nodes[j].y += (dy / d) * push;
      }
    }
    // Attraction along associations keeps connected objects at a readable distance.
    for (const [i, j] of links) {
      const dx = nodes[j].x - nodes[i].x;
      const dy = nodes[j].y - nodes[i].y;
      const d = Math.hypot(dx, dy) || 1;
      const pull = ((d - LINK) / d) * 0.09 * alpha;
      nodes[i].x += dx * pull;
      nodes[i].y += dy * pull;
      nodes[j].x -= dx * pull;
      nodes[j].y -= dy * pull;
    }
    // Light gravity: stay near the middle so the model does not drift into a line.
    for (const node of nodes) {
      node.x -= node.x * 0.012 * alpha;
      node.y -= node.y * 0.012 * alpha;
    }
  }

  // Rectangles, not points: push apart any pair whose boxes still touch.
  const GAP = GAP_X_MIN;
  for (let pass = 0; pass < 90; pass += 1) {
    let moved = false;
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        const a = nodes[i];
        const b = nodes[j];
        const overlapX = (a.w + b.w) / 2 + GAP - Math.abs(b.x - a.x);
        const overlapY = (a.h + b.h) / 2 + GAP - Math.abs(b.y - a.y);
        if (overlapX <= 0 || overlapY <= 0) continue;
        moved = true;
        // Separate along the axis that needs the smaller move.
        if (overlapX < overlapY) {
          const dir = b.x >= a.x ? 1 : -1;
          a.x -= (dir * overlapX) / 2;
          b.x += (dir * overlapX) / 2;
        } else {
          const dir = b.y >= a.y ? 1 : -1;
          a.y -= (dir * overlapY) / 2;
          b.y += (dir * overlapY) / 2;
        }
      }
    }
    if (!moved) break;
  }

  // Fit the settled cloud into the canvas: scale the gaps, never the boxes.
  const minX = Math.min(...nodes.map((n) => n.x - n.w / 2));
  const maxX = Math.max(...nodes.map((n) => n.x + n.w / 2));
  const minY = Math.min(...nodes.map((n) => n.y - n.h / 2));
  const maxY = Math.max(...nodes.map((n) => n.y + n.h / 2));
  const innerW = Math.max(1, width - PAD * 2);
  const innerH = Math.max(1, targetHeight - PAD * 2);
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  // Fit the settled cloud into the canvas: stretch the gaps on each axis independently
  // (up to 2×) so the model reads at panel scale instead of sitting as a small island,
  // but never shrink the boxes themselves.
  const scaleX = clamp(innerW / spanX, 1, 3);
  const scaleY = clamp(innerH / spanY, 1, 3);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  for (const node of nodes) {
    positions.set(node.id, {
      x: clamp(
        width / 2 + (node.x - cx) * scaleX,
        node.w / 2 + 8,
        Math.max(node.w / 2 + 8, width - node.w / 2 - 8),
      ),
      y: clamp(
        targetHeight / 2 + (node.y - cy) * scaleY,
        node.h / 2 + 8,
        Math.max(node.h / 2 + 8, targetHeight - node.h / 2 - 8),
      ),
    });
  }

  return { positions };
}

function rectEdgePoint(
  cx: number,
  cy: number,
  w: number,
  h: number,
  towardX: number,
  towardY: number,
): Point {
  const dx = towardX - cx;
  const dy = towardY - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const hw = w / 2;
  const hh = h / 2;
  const sx = dx !== 0 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const sy = dy !== 0 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(sx, sy);
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Label boxes are estimated, not measured: the chip is 16px tall and sized from the text. */
function labelSize(label: string): { w: number; h: number } {
  return { w: Math.max(52, [...label].length * 7 + 12), h: 16 };
}

function overlaps(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    Math.abs(a.x - b.x) * 2 < a.w + b.w &&
    Math.abs(a.y - b.y) * 2 < a.h + b.h
  );
}

/**
 * Associations usually run between the same two bands, so their labels all landed
 * within a few pixels of each other. Greedy placement: for each label try the edge
 * midpoint, then offsets along the normal and along the edge, and keep the first spot
 * clear of already-placed labels and of every box.
 */
function placeLabels(
  edges: DrawnEdge[],
  boxes: BoxLayout[],
): DrawnEdge[] {
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const obstacles = boxes.map((b) => ({ x: b.cx, y: b.cy, w: b.w, h: b.h }));
  // A label sits *beside* its line by default: centred on the line it covered its own arrow.
  const PERP = [12, -12, 22, -22, 32, -32];
  const ALONG = [0, -0.1, 0.1, -0.2, 0.2, -0.3, 0.3];

  /** Distance from a point to a segment — used to keep chips off the other arrows. */
  const distanceToSegment = (
    px: number,
    py: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): number => {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    const t = clamp(((px - x1) * vx + (py - y1) * vy) / len2, 0, 1);
    return Math.hypot(px - (x1 + vx * t), py - (y1 + vy * t));
  };

  return edges.map((edge) => {
    const dx = edge.x2 - edge.x1;
    const dy = edge.y2 - edge.y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const size = labelSize(edge.label);

    let best = {
      x: edge.labelX + nx * PERP[0],
      y: edge.labelY + ny * PERP[0],
      score: Number.POSITIVE_INFINITY,
    };
    for (const along of ALONG) {
      for (const perp of PERP) {
        const cx = edge.labelX + dx * along + nx * perp;
        const cy = edge.labelY + dy * along + ny * perp;
        const chip = { x: cx, y: cy, w: size.w, h: size.h };
        let score = 0;
        for (const other of placed) if (overlaps(chip, other)) score += 3;
        for (const obstacle of obstacles) if (overlaps(chip, obstacle)) score += 3;
        // Crossing another arrow (its own included) is worth less than a box collision.
        for (const line of edges) {
          if (distanceToSegment(cx, cy, line.x1, line.y1, line.x2, line.y2) < 10) {
            score += 1;
          }
        }
        if (score < best.score) best = { x: cx, y: cy, score };
        if (score === 0) break;
      }
      if (best.score === 0) break;
    }

    placed.push({ x: best.x, y: best.y, w: size.w, h: size.h });
    return { ...edge, labelX: best.x, labelY: best.y };
  });
}

/**
 * Interior domain model of one bounded context:
 * boxes = domain objects, edges = associations, Root = aggregate-entry role.
 */
export function DomainContextModelDiagram({
  contextId,
  objects,
  associations,
}: {
  contextId: string;
  objects: DomainContextObjectRef[];
  associations: DomainContextObjectAssociationRef[];
}) {
  const { t } = useTranslation("ontology");
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  const dragRef = useRef<{
    id: string;
    originX: number;
    originY: number;
    startCx: number;
    startCy: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setSize({
        width: Math.round(el.clientWidth),
        height: Math.round(el.clientHeight),
      });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [objects.length]);

  const width = size.width;
  const height = size.height;

  const layout = useMemo(() => {
    if (width <= 0 || height <= 0) {
      return { positions: new Map<string, Point>(), height: 0 };
    }
    return layeredCenters(objects, associations, width, height);
  }, [associations, height, objects, width]);

  const boxes = useMemo((): BoxLayout[] => {
    return objects.map((object) => {
      const w = boxWidth(object.name);
      const h = boxHeight(Boolean(object.is_root));
      const pos = dragged[object.id] ?? layout.positions.get(object.id) ?? {
        x: width / 2,
        y: height / 2,
      };
      return {
        id: object.id,
        object,
        cx: clamp(pos.x, w / 2 + 8, Math.max(w / 2 + 8, width - w / 2 - 8)),
        cy: clamp(pos.y, h / 2 + 8, Math.max(h / 2 + 8, height - h / 2 - 8)),
        w,
        h,
      };
    });
  }, [dragged, height, layout.positions, objects, width]);

  const boxById = useMemo(() => {
    const map = new Map<string, BoxLayout>();
    for (const box of boxes) map.set(box.id, box);
    return map;
  }, [boxes]);

  const edges = useMemo((): DrawnEdge[] => {
    const drawn: DrawnEdge[] = [];
    const groups = new Map<string, DomainContextObjectAssociationRef[]>();
    for (const a of associations) {
      if (a.from_object_id === a.to_object_id) continue;
      if (!boxById.has(a.from_object_id) || !boxById.has(a.to_object_id)) {
        continue;
      }
      const key = [a.from_object_id, a.to_object_id].sort().join("|");
      const list = groups.get(key) ?? [];
      list.push(a);
      groups.set(key, list);
    }
    for (const group of groups.values()) {
      group.forEach((a, index) => {
        const from = boxById.get(a.from_object_id);
        const to = boxById.get(a.to_object_id);
        if (!from || !to) return;
        const dx = to.cx - from.cx;
        const dy = to.cy - from.cy;
        const len = Math.hypot(dx, dy) || 1;
        const px = -dy / len;
        const py = dx / len;
        const offset = (index - (group.length - 1) / 2) * 14;
        const start = rectEdgePoint(
          from.cx,
          from.cy,
          from.w,
          from.h,
          to.cx,
          to.cy,
        );
        const end = rectEdgePoint(to.cx, to.cy, to.w, to.h, from.cx, from.cy);
        const x1 = start.x + px * offset;
        const y1 = start.y + py * offset;
        const x2 = end.x + px * offset;
        const y2 = end.y + py * offset;
        // One edge labels at the middle; several spread out along the run.
        const t =
          group.length === 1 ? 0.5 : 0.32 + (0.36 * index) / (group.length - 1);
        drawn.push({
          id: a.id,
          x1,
          y1,
          x2,
          y2,
          label: a.name,
          labelX: x1 + (x2 - x1) * t,
          labelY: y1 + (y2 - y1) * t,
        });
      });
    }
    return placeLabels(drawn, boxes);
  }, [associations, boxById, boxes]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      const drag = dragRef.current;
      const el = containerRef.current;
      if (!drag || !el) return;
      const dx = event.clientX - drag.originX;
      const dy = event.clientY - drag.originY;
      const rect = el.getBoundingClientRect();
      const box = boxes.find((b) => b.id === drag.id);
      const w = box?.w ?? BOX_MIN_W;
      const h = box?.h ?? BOX_H;
      setDragged((prev) => ({
        ...prev,
        [drag.id]: {
          x: clamp(drag.startCx + dx, w / 2 + 8, rect.width - w / 2 - 8),
          y: clamp(drag.startCy + dy, h / 2 + 8, rect.height - h / 2 - 8),
        },
      }));
    },
    [boxes],
  );

  if (objects.length === 0) {
    return (
      <div className="domain-model-diagram domain-model-diagram--empty">
        <p className="page-subtitle">
          {t("editor.external.modelDiagramEmpty")}{" "}
          <Link to={`/domain-services/contexts/${contextId}/objects`}>
            {t("editor.external.tabDomainObjects")}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="domain-model-diagram">
      <div
        className="domain-model-diagram__canvas"
        ref={containerRef}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          dragRef.current = null;
        }}
      >
        {width > 0 && height > 0 ? (
          <>
            <svg
              className="domain-model-diagram__edges"
              width={width}
              height={height}
              aria-hidden
            >
              <defs>
                <marker
                  id="domain-model-diagram-arrow"
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const mx = edge.labelX;
                const my = edge.labelY;
                const labelW = Math.max(52, [...edge.label].length * 7 + 12);
                return (
                  <g key={edge.id}>
                    <line
                      x1={edge.x1}
                      y1={edge.y1}
                      x2={edge.x2}
                      y2={edge.y2}
                      className="domain-model-diagram__edge"
                      markerEnd="url(#domain-model-diagram-arrow)"
                    />
                    <rect
                      x={mx - labelW / 2}
                      y={my - 8}
                      width={labelW}
                      height={16}
                      rx={3}
                      className="domain-model-diagram__edge-label-bg"
                    />
                    <text
                      x={mx}
                      y={my + 3.5}
                      textAnchor="middle"
                      className="domain-model-diagram__edge-label"
                    >
                      {edge.label}
                    </text>
                  </g>
                );
              })}
            </svg>
            {boxes.map((box) => (
              <div
                key={box.id}
                className={
                  box.object.is_root
                    ? "domain-model-diagram__box domain-model-diagram__box--root"
                    : "domain-model-diagram__box"
                }
                style={{
                  width: box.w,
                  height: box.h,
                  left: box.cx - box.w / 2,
                  top: box.cy - box.h / 2,
                }}
                title={box.object.name}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragRef.current = {
                    id: box.id,
                    originX: event.clientX,
                    originY: event.clientY,
                    startCx: box.cx,
                    startCy: box.cy,
                  };
                }}
              >
                <span className="domain-model-diagram__box-title">
                  {box.object.name}
                </span>
                {box.object.is_root ? (
                  <span className="domain-model-diagram__box-role">
                    {t("editor.external.domainObjectRoot")}
                  </span>
                ) : null}
              </div>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}
