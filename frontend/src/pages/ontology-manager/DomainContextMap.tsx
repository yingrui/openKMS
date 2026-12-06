import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import { forceCollide, forceX, forceY } from "d3-force";
import { EmptyState } from "../../styles/design-system";
import { Boxes, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  fetchDomainContext,
  type DomainContextRelationResponse,
  type DomainContextResponse,
} from "../../data/externalServicesApi";
import "../catalog/external-services.scss";

type MapNode = {
  id: string;
  kind: "domainObject" | "empty";
  name: string;
  contextId: string;
  contextName: string;
  color: string;
  objectId?: string;
  x?: number;
  y?: number;
};

type MapLink = {
  source: string | MapNode;
  target: string | MapNode;
  role: "concept" | "association";
  label?: string;
};

type Point = { x: number; y: number };

const CONTEXT_COLORS = [
  "#0f766e",
  "#b45309",
  "#1d4ed8",
  "#be123c",
  "#047857",
  "#a16207",
  "#0369a1",
  "#7c2d12",
];
const CONCEPT_LINK = "rgba(71, 85, 105, 0.85)";
const ASSOCIATION_LINK = "rgba(100, 116, 139, 0.55)";
const RELATION_LINK = "rgba(15, 23, 42, 0.72)";
const HULL_FILL_ALPHA = "18";
const SYMMETRIC_KINDS = new Set(["partnership", "shared_kernel"]);

function clusterAnchors(count: number, width: number, height: number): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: width / 2, y: height / 2 }];
  const cx = width / 2;
  const cy = height / 2;
  const r = Math.min(width, height) * 0.28;
  return Array.from({ length: count }, (_, i) => {
    const a = (Math.PI * 2 * i) / count - Math.PI / 2;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  });
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 2) return sorted;
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of sorted) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0
    ) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0
    ) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function padHull(hull: Point[], pad: number): Point[] {
  if (hull.length === 0) return hull;
  const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
  const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
  return hull.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / len) * pad, y: p.y + (dy / len) * pad };
  });
}

/**
 * Classic Context Map: each bounded context is a region of carefully chosen domain objects;
 * same display name across contexts gets a concept bridge; strategic relations are labeled
 * arrows between region centroids.
 */
export function DomainContextMap({
  contexts,
  relations = [],
}: {
  contexts: DomainContextResponse[];
  relations?: DomainContextRelationResponse[];
}) {
  const { t } = useTranslation("ontology");
  const navigate = useNavigate();
  const graphRef = useRef<ForceGraphMethods<MapNode, MapLink> | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [loading, setLoading] = useState(true);
  const [details, setDetails] = useState<DomainContextResponse[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const ctxDetails = await Promise.all(
          contexts.map((c) => fetchDomainContext(c.id)),
        );
        if (!cancelled) setDetails(ctxDetails);
      } catch (e: unknown) {
        if (!cancelled) {
          toast.error(
            e instanceof Error ? e.message : t("editor.external.loadFailed"),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (contexts.length === 0) {
      setDetails([]);
      setLoading(false);
      return;
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [contexts, t]);

  const colorByContext = useMemo(() => {
    const map = new Map<string, string>();
    details.forEach((c, i) => {
      map.set(c.id, CONTEXT_COLORS[i % CONTEXT_COLORS.length]);
    });
    return map;
  }, [details]);

  const graphData = useMemo(() => {
    const nodes: MapNode[] = [];
    const nameGroups = new Map<string, string[]>();

    for (const context of details) {
      const color = colorByContext.get(context.id) ?? CONTEXT_COLORS[0];
      if (context.domain_objects.length === 0) {
        nodes.push({
          id: `empty:${context.id}`,
          kind: "empty",
          name: t("editor.external.mapEmptyContext"),
          contextId: context.id,
          contextName: context.display_name,
          color,
        });
        continue;
      }
      for (const obj of context.domain_objects) {
        const nodeId = obj.id;
        nodes.push({
          id: nodeId,
          kind: "domainObject",
          name: obj.name,
          contextId: context.id,
          contextName: context.display_name,
          color,
          objectId: obj.id,
        });
        const key = obj.name.trim().toLowerCase();
        if (!key) continue;
        const list = nameGroups.get(key) ?? [];
        list.push(nodeId);
        nameGroups.set(key, list);
      }
    }

    const links: MapLink[] = [];
    for (const ids of nameGroups.values()) {
      if (ids.length < 2) continue;
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const a = nodes.find((n) => n.id === ids[i]);
          const b = nodes.find((n) => n.id === ids[j]);
          if (!a || !b || a.contextId === b.contextId) continue;
          links.push({ source: a.id, target: b.id, role: "concept" });
        }
      }
    }

    for (const context of details) {
      for (const assoc of context.domain_object_associations ?? []) {
        // Self-loops (e.g. Has_Parent on Disease) break the force layout and clutter the region.
        if (assoc.from_object_id === assoc.to_object_id) continue;
        const hasFrom = nodes.some((n) => n.id === assoc.from_object_id);
        const hasTo = nodes.some((n) => n.id === assoc.to_object_id);
        if (!hasFrom || !hasTo) continue;
        links.push({
          source: assoc.from_object_id,
          target: assoc.to_object_id,
          role: "association",
          label: assoc.name,
        });
      }
    }

    return { nodes, links };
  }, [colorByContext, details, t]);

  const contextOrder = useMemo(() => details.map((c) => c.id), [details]);

  useEffect(() => {
    if (loading) return;
    const el = containerRef.current;
    if (!el) return;
    const HINT_AND_GAP = 48;
    const BOTTOM_PAD = 24;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      setSize({
        width: Math.round(el.clientWidth),
        height: Math.max(
          320,
          Math.round(window.innerHeight - top - HINT_AND_GAP - BOTTOM_PAD),
        ),
      });
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [loading]);

  useEffect(() => {
    if (size.width <= 0 || size.height <= 0 || graphData.nodes.length === 0) return;
    const g = graphRef.current;
    if (!g) return;

    const anchors = clusterAnchors(contextOrder.length, size.width, size.height);
    const anchorByContext = new Map(
      contextOrder.map((id, i) => [id, anchors[i] ?? { x: size.width / 2, y: size.height / 2 }]),
    );

    g.d3Force(
      "clusterX",
      forceX<MapNode>((node) => anchorByContext.get(node.contextId)?.x ?? size.width / 2).strength(
        0.35,
      ),
    );
    g.d3Force(
      "clusterY",
      forceY<MapNode>((node) => anchorByContext.get(node.contextId)?.y ?? size.height / 2).strength(
        0.35,
      ),
    );
    g.d3Force(
      "collide",
      forceCollide<MapNode>()
        .radius((node) => (node.kind === "empty" ? 28 : 22 + node.name.length * 1.2))
        .strength(0.9),
    );

    const charge = g.d3Force("charge");
    if (charge && typeof charge.strength === "function") {
      charge.strength(-120);
    }
    const linkF = g.d3Force("link");
    // Keep associations short so a region stays a region; concept bridges may stretch.
    if (linkF && typeof linkF.distance === "function") {
      linkF.distance((link: MapLink) => (link.role === "association" ? 52 : 180));
    }
    if (linkF && typeof linkF.strength === "function") {
      linkF.strength((link: MapLink) => (link.role === "association" ? 0.55 : 0.08));
    }

    g.d3ReheatSimulation?.();
    const timer = window.setTimeout(() => g.zoomToFit?.(500, 56), 120);
    return () => window.clearTimeout(timer);
  }, [contextOrder, graphData, size.height, size.width]);

  const centroidByContext = useCallback(() => {
    const map = new Map<string, Point>();
    for (const context of details) {
      const members = graphData.nodes.filter(
        (n) => n.contextId === context.id && n.x != null && n.y != null,
      );
      if (members.length === 0) continue;
      map.set(context.id, {
        x: members.reduce((s, n) => s + (n.x as number), 0) / members.length,
        y: members.reduce((s, n) => s + (n.y as number), 0) / members.length,
      });
    }
    return map;
  }, [details, graphData.nodes]);

  const paintHulls = useCallback(
    (ctx: CanvasRenderingContext2D, globalScale: number) => {
      for (const context of details) {
        const members = graphData.nodes.filter(
          (n) => n.contextId === context.id && n.x != null && n.y != null,
        );
        if (members.length === 0) continue;
        const color = colorByContext.get(context.id) ?? CONTEXT_COLORS[0];
        const points = members.map((n) => ({ x: n.x as number, y: n.y as number }));
        let hull = convexHull(points);
        if (hull.length < 3) {
          const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
          const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
          const r = 48;
          hull = [
            { x: cx - r, y: cy - r },
            { x: cx + r, y: cy - r },
            { x: cx + r, y: cy + r },
            { x: cx - r, y: cy + r },
          ];
        } else {
          hull = padHull(hull, 36);
        }

        ctx.beginPath();
        ctx.moveTo(hull[0].x, hull[0].y);
        for (let i = 1; i < hull.length; i += 1) {
          ctx.lineTo(hull[i].x, hull[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = `${color}${HULL_FILL_ALPHA}`;
        ctx.fill();
        ctx.setLineDash([6 / globalScale, 4 / globalScale]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5 / globalScale;
        ctx.stroke();
        ctx.setLineDash([]);

        const top = hull.reduce((a, b) => (a.y < b.y ? a : b));
        const fontSize = 13 / globalScale;
        const label = context.display_name;
        ctx.font = `600 ${fontSize}px sans-serif`;
        const tw = ctx.measureText(label).width;
        const lx = top.x;
        const ly = top.y - 8 / globalScale;
        ctx.fillStyle = "rgba(255,255,255,0.88)";
        ctx.fillRect(lx - tw / 2 - 4 / globalScale, ly - fontSize - 2 / globalScale, tw + 8 / globalScale, fontSize + 4 / globalScale);
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillStyle = color;
        ctx.fillText(label, lx, ly);
      }
    },
    [colorByContext, details, graphData.nodes],
  );

  const paintRelations = useCallback(
    (ctx: CanvasRenderingContext2D, globalScale: number) => {
      const centroids = centroidByContext();
      const known = new Set(details.map((c) => c.id));
      const visible = relations.filter(
        (rel) => known.has(rel.from_context_id) && known.has(rel.to_context_id),
      );

      // Same context-pair may have several kinds (U/D + customer–supplier). Offset so
      // labels do not stack into "U Customer-supplier D".
      const groups = new Map<string, DomainContextRelationResponse[]>();
      for (const rel of visible) {
        const key = [rel.from_context_id, rel.to_context_id].sort().join("|");
        const list = groups.get(key) ?? [];
        list.push(rel);
        groups.set(key, list);
      }

      for (const group of groups.values()) {
        group.forEach((rel, index) => {
          const from = centroids.get(rel.from_context_id);
          const to = centroids.get(rel.to_context_id);
          if (!from || !to) return;

          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const px = -uy;
          const py = ux;
          const offset =
            (index - (group.length - 1) / 2) * (22 / globalScale);

          // Start/end near the rim of each region, not on a random interior node.
          const inset = Math.min(56, len * 0.28);
          const x1 = from.x + ux * inset + px * offset;
          const y1 = from.y + uy * inset + py * offset;
          const x2 = to.x - ux * inset + px * offset;
          const y2 = to.y - uy * inset + py * offset;

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.strokeStyle = RELATION_LINK;
          ctx.lineWidth = 2.4 / globalScale;
          ctx.stroke();

          if (!SYMMETRIC_KINDS.has(rel.kind)) {
            const arrow = 11 / globalScale;
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(
              x2 - ux * arrow - uy * arrow * 0.55,
              y2 - uy * arrow + ux * arrow * 0.55,
            );
            ctx.lineTo(
              x2 - ux * arrow + uy * arrow * 0.55,
              y2 - uy * arrow - ux * arrow * 0.55,
            );
            ctx.closePath();
            ctx.fillStyle = RELATION_LINK;
            ctx.fill();
          }

          const label = t(`editor.external.mapRelationKind.${rel.kind}`);
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const fontSize = 11 / globalScale;
          ctx.font = `600 ${fontSize}px sans-serif`;
          const tw = ctx.measureText(label).width;
          const pad = 5 / globalScale;
          ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
          ctx.strokeStyle = RELATION_LINK;
          ctx.lineWidth = 1 / globalScale;
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(
              mx - tw / 2 - pad,
              my - fontSize / 2 - pad,
              tw + pad * 2,
              fontSize + pad * 2,
              3 / globalScale,
            );
          } else {
            ctx.rect(
              mx - tw / 2 - pad,
              my - fontSize / 2 - pad,
              tw + pad * 2,
              fontSize + pad * 2,
            );
          }
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#0f172a";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(label, mx, my);
        });
      }
    },
    [centroidByContext, details, relations, t],
  );

  if (contexts.length === 0) {
    return (
      <EmptyState
        icon={<Boxes size={32} aria-hidden />}
        title={t("editor.external.emptyContexts")}
        description={t("editor.external.emptyContextsHint")}
      />
    );
  }

  if (loading) {
    return (
      <div className="ds-loading domain-services-map">
        <Loader2 size={32} className="ds-loading__spinner" aria-hidden />
        <p>{t("shared.loading")}</p>
      </div>
    );
  }

  const hasAnyObjects = details.some((c) => c.domain_objects.length > 0);

  return (
    <div className="domain-services-map domain-services-map--fill">
      <div
        className="domain-services-map__canvas"
        ref={containerRef}
        style={size.height > 0 ? { height: size.height } : undefined}
      >
        {size.width > 0 && size.height > 0 ? (
          <ForceGraph2D
            ref={graphRef}
            width={size.width}
            height={size.height}
            graphData={graphData}
            nodeId="id"
            nodeLabel={(n) => {
              const node = n as MapNode;
              return `${node.contextName} · ${node.name}`;
            }}
            onRenderFramePre={(ctx, globalScale) => paintHulls(ctx, globalScale)}
            onRenderFramePost={(ctx, globalScale) => paintRelations(ctx, globalScale)}
            nodeCanvasObject={(node, ctx, globalScale) => {
              const n = node as MapNode;
              const x = n.x ?? 0;
              const y = n.y ?? 0;
              const label = n.name;
              const fontSize = 11 / globalScale;
              ctx.font = `${fontSize}px sans-serif`;
              const textW = ctx.measureText(label).width;
              const padX = 8 / globalScale;
              const padY = 5 / globalScale;
              const w = textW + padX * 2;
              const h = fontSize + padY * 2;
              ctx.fillStyle = n.kind === "empty" ? "#f8fafc" : "#fff7ed";
              ctx.strokeStyle = n.color;
              ctx.lineWidth = 1.25 / globalScale;
              const left = x - w / 2;
              const top = y - h / 2;
              ctx.beginPath();
              if (typeof ctx.roundRect === "function") {
                ctx.roundRect(left, top, w, h, 3 / globalScale);
              } else {
                ctx.rect(left, top, w, h);
              }
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = "#1e293b";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(label, x, y);
            }}
            nodePointerAreaPaint={(node, color, ctx) => {
              const n = node as MapNode;
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(n.x ?? 0, n.y ?? 0, 18, 0, 2 * Math.PI);
              ctx.fill();
            }}
            onNodeClick={(node) => {
              const n = node as MapNode;
              navigate(`/domain-services/contexts/${n.contextId}/objects`);
            }}
            linkColor={(link) =>
              (link as MapLink).role === "association"
                ? ASSOCIATION_LINK
                : CONCEPT_LINK
            }
            linkWidth={(link) =>
              (link as MapLink).role === "association" ? 1.2 : 2.2
            }
            linkDirectionalArrowLength={(link) =>
              (link as MapLink).role === "association" ? 4 : 0
            }
            linkDirectionalArrowRelPos={1}
            linkLabel={(link) => (link as MapLink).label ?? ""}
            cooldownTicks={100}
            enableNodeDrag
          />
        ) : null}
      </div>
      {!hasAnyObjects ? (
        <p className="page-subtitle domain-services-map__hint">
          {t("editor.external.mapEmptyObjects")}
        </p>
      ) : relations.length === 0 ? (
        <p className="page-subtitle domain-services-map__hint">
          {t("editor.external.mapEmptyRelations")}
        </p>
      ) : (
        <p className="page-subtitle domain-services-map__hint">
          {t("editor.external.mapClassicHint")}
        </p>
      )}
    </div>
  );
}
