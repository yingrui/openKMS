import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../../styles/design-system";
import { Boxes } from "lucide-react";
import {
  type DomainContextRelationKind,
  type DomainContextRelationResponse,
  type DomainContextResponse,
} from "../../data/externalServicesApi";
import "./domain-services.scss";

type Point = { x: number; y: number };

type BoxLayout = {
  id: string;
  context: DomainContextResponse;
  cx: number;
  cy: number;
  w: number;
  h: number;
  tone: string;
};

type DrawnEdge = {
  id: string;
  kind: DomainContextRelationKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Mid-edge pattern name (Partnership / Shared Kernel / Customer–Supplier). */
  midLabel: string | null;
  /** Near-from role, Context Mapper style: "U" | "U,S". */
  fromRole: string | null;
  /** Near-to role: "D" | "D,C". */
  toRole: string | null;
  description: string;
};

const BOX_H = 64;
const BOX_MIN_W = 168;
const BOX_MAX_W = 260;
/** Distinct tones (inline --map-tone; Context Mapper–like palette). */
const BOX_TONES = [
  "#0f766e",
  "#b45309",
  "#1d4ed8",
  "#be123c",
  "#047857",
  "#a16207",
  "#0369a1",
  "#7c2d12",
];
const SYMMETRIC_KINDS = new Set<DomainContextRelationKind>([
  "partnership",
  "shared_kernel",
]);

function boxWidth(name: string): number {
  // CJK and Latin share a rough width budget for the oval.
  return Math.min(BOX_MAX_W, Math.max(BOX_MIN_W, [...name].length * 12 + 48));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function connectedComponents(
  ids: string[],
  relations: DomainContextRelationResponse[],
): string[][] {
  const idSet = new Set(ids);
  const parent = new Map<string, string>();
  for (const id of ids) parent.set(id, id);
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p !== x) {
      const root = find(p);
      parent.set(x, root);
      return root;
    }
    return p;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const rel of relations) {
    if (!idSet.has(rel.from_context_id) || !idSet.has(rel.to_context_id)) {
      continue;
    }
    union(rel.from_context_id, rel.to_context_id);
  }
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const root = find(id);
    const list = groups.get(root) ?? [];
    list.push(id);
    groups.set(root, list);
  }
  return [...groups.values()].sort(
    (a, b) => b.length - a.length || a[0].localeCompare(b[0]),
  );
}

/** Prefer left→right flow for directed edges (U/S left, D/C right). */
function orderComponent(
  comp: string[],
  relations: DomainContextRelationResponse[],
): string[] {
  if (comp.length <= 1) return comp;
  const members = new Set(comp);
  const directed = relations.filter(
    (rel) =>
      members.has(rel.from_context_id) &&
      members.has(rel.to_context_id) &&
      !SYMMETRIC_KINDS.has(rel.kind),
  );
  if (directed.length === 0) return [...comp].sort();
  const score = new Map(comp.map((id) => [id, 0]));
  for (const rel of directed) {
    score.set(rel.from_context_id, (score.get(rel.from_context_id) ?? 0) - 1);
    score.set(rel.to_context_id, (score.get(rel.to_context_id) ?? 0) + 1);
  }
  return [...comp].sort(
    (a, b) => (score.get(a) ?? 0) - (score.get(b) ?? 0) || a.localeCompare(b),
  );
}

/** Place related contexts near each other; isolates get their own slot. */
function clusterCenters(
  ids: string[],
  relations: DomainContextRelationResponse[],
  width: number,
  height: number,
  widthById: Map<string, number>,
): Map<string, Point> {
  const components = connectedComponents(ids, relations);
  const result = new Map<string, Point>();
  if (ids.length === 0) return result;

  const maxW = Math.max(...ids.map((id) => widthById.get(id) ?? BOX_MIN_W));
  const padX = maxW / 2 + 36;
  const padY = BOX_H / 2 + 36;
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  const bandH = usableH / Math.max(1, components.length);

  components.forEach((comp, bandIndex) => {
    const ordered = orderComponent(comp, relations);
    const cy = padY + bandH * bandIndex + bandH / 2;
    const n = ordered.length;
    if (n === 1) {
      const id = ordered[0];
      result.set(id, {
        x: padX + usableW / 2,
        y: clamp(cy, padY, height - BOX_H / 2 - 12),
      });
      return;
    }
    const span = Math.min(usableW, (n - 1) * (maxW + 200));
    const startX = padX + (usableW - span) / 2;
    ordered.forEach((id, i) => {
      const w = widthById.get(id) ?? BOX_MIN_W;
      const x = startX + (span * i) / Math.max(1, n - 1);
      result.set(id, {
        x: clamp(x, w / 2 + 12, width - w / 2 - 12),
        y: clamp(cy, BOX_H / 2 + 12, height - BOX_H / 2 - 12),
      });
    });
  });
  return result;
}

function ellipseEdgePoint(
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
  const rx = w / 2;
  const ry = h / 2;
  const len = Math.hypot(dx / rx, dy / ry) || 1;
  return { x: cx + dx / len, y: cy + dy / len };
}

/**
 * Role labels at edge ends — Context Mapper CML style:
 *   [U,S] → [D,C] for customer–supplier
 *   [U] → [D] for plain upstream–downstream
 * Symmetric patterns only get a mid-edge name.
 */
function edgeRoles(kind: DomainContextRelationKind): {
  from: string | null;
  to: string | null;
  mid: boolean;
} {
  if (kind === "upstream_downstream") {
    return { from: "U", to: "D", mid: false };
  }
  if (kind === "customer_supplier") {
    // Roles alone imply Customer/Supplier — no mid-edge name (same as U/D).
    return { from: "U,S", to: "D,C", mid: false };
  }
  return { from: null, to: null, mid: true };
}

function rolePillWidth(label: string): number {
  return Math.max(28, [...label].length * 8 + 14);
}

/**
 * Strategic Context Map (Vernon / Brandolini / Context Mapper):
 * oval per bounded context (name only), roles on edge ends, pattern on mid when needed.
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
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragged, setDragged] = useState<Record<string, Point>>({});
  const [hoverEdgeId, setHoverEdgeId] = useState<string | null>(null);
  const dragRef = useRef<{
    id: string;
    originX: number;
    originY: number;
    startCx: number;
    startCy: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const details = useMemo(
    () => contexts.filter((c) => c.api_name !== "unassigned"),
    [contexts],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const HINT_AND_GAP = 48;
    const BOTTOM_PAD = 24;
    const measure = () => {
      const top = el.getBoundingClientRect().top;
      setSize({
        width: Math.round(el.clientWidth),
        height: Math.max(
          480,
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
  }, [details.length]);

  const autoLayout = useMemo(() => {
    if (size.width <= 0 || size.height <= 0) {
      return new Map<string, Point>();
    }
    const widthById = new Map(
      details.map((c) => [c.id, boxWidth(c.display_name)]),
    );
    return clusterCenters(
      details.map((c) => c.id),
      relations,
      size.width,
      size.height,
      widthById,
    );
  }, [details, relations, size.height, size.width]);

  const boxes = useMemo((): BoxLayout[] => {
    return details.map((context, i) => {
      const w = boxWidth(context.display_name);
      const pos = dragged[context.id] ?? autoLayout.get(context.id) ?? {
        x: size.width / 2,
        y: size.height / 2,
      };
      return {
        id: context.id,
        context,
        cx: clamp(pos.x, w / 2 + 8, Math.max(w / 2 + 8, size.width - w / 2 - 8)),
        cy: clamp(
          pos.y,
          BOX_H / 2 + 8,
          Math.max(BOX_H / 2 + 8, size.height - BOX_H / 2 - 8),
        ),
        w,
        h: BOX_H,
        tone: BOX_TONES[i % BOX_TONES.length],
      };
    });
  }, [autoLayout, details, dragged, size.height, size.width]);

  const boxById = useMemo(() => {
    const map = new Map<string, BoxLayout>();
    for (const box of boxes) map.set(box.id, box);
    return map;
  }, [boxes]);

  const edges = useMemo((): DrawnEdge[] => {
    const known = new Set(boxes.map((b) => b.id));
    const visible = relations.filter(
      (rel) => known.has(rel.from_context_id) && known.has(rel.to_context_id),
    );
    const groups = new Map<string, DomainContextRelationResponse[]>();
    for (const rel of visible) {
      const key = [rel.from_context_id, rel.to_context_id].sort().join("|");
      const list = groups.get(key) ?? [];
      list.push(rel);
      groups.set(key, list);
    }

    const drawn: DrawnEdge[] = [];
    for (const group of groups.values()) {
      group.forEach((rel, index) => {
        const from = boxById.get(rel.from_context_id);
        const to = boxById.get(rel.to_context_id);
        if (!from || !to) return;
        const dx = to.cx - from.cx;
        const dy = to.cy - from.cy;
        const len = Math.hypot(dx, dy) || 1;
        const px = -dy / len;
        const py = dx / len;
        const offset = (index - (group.length - 1) / 2) * 22;
        const start = ellipseEdgePoint(
          from.cx,
          from.cy,
          from.w,
          from.h,
          to.cx,
          to.cy,
        );
        const end = ellipseEdgePoint(
          to.cx,
          to.cy,
          to.w,
          to.h,
          from.cx,
          from.cy,
        );
        const roles = edgeRoles(rel.kind);
        drawn.push({
          id: rel.id,
          kind: rel.kind,
          x1: start.x + px * offset,
          y1: start.y + py * offset,
          x2: end.x + px * offset,
          y2: end.y + py * offset,
          midLabel: roles.mid
            ? t(`editor.external.mapRelationKind.${rel.kind}`)
            : null,
          fromRole: roles.from,
          toRole: roles.to,
          description: (rel.description ?? "").trim(),
        });
      });
    }
    return drawn;
  }, [boxById, boxes, relations, t]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent) => {
      const drag = dragRef.current;
      const el = containerRef.current;
      if (!drag || !el) return;
      const dx = event.clientX - drag.originX;
      const dy = event.clientY - drag.originY;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      const rect = el.getBoundingClientRect();
      const box = boxes.find((b) => b.id === drag.id);
      const w = box?.w ?? BOX_MIN_W;
      setDragged((prev) => ({
        ...prev,
        [drag.id]: {
          x: clamp(drag.startCx + dx, w / 2 + 8, rect.width - w / 2 - 8),
          y: clamp(
            drag.startCy + dy,
            BOX_H / 2 + 8,
            rect.height - BOX_H / 2 - 8,
          ),
        },
      }));
    },
    [boxes],
  );

  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    if (drag?.moved) suppressClickRef.current = true;
    dragRef.current = null;
  }, []);

  if (contexts.length === 0 || details.length === 0) {
    return (
      <EmptyState
        icon={<Boxes size={32} aria-hidden />}
        title={t("editor.external.emptyContexts")}
        description={t("editor.external.emptyContextsHint")}
      />
    );
  }

  const hoverEdge = edges.find((e) => e.id === hoverEdgeId) ?? null;

  return (
    <div className="domain-services-map domain-services-map--fill">
      <div
        className="domain-services-map__canvas domain-services-map__canvas--boxes"
        ref={containerRef}
        style={
          size.height > 0
            ? { height: size.height, minHeight: size.height }
            : undefined
        }
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        {size.width > 0 && size.height > 0 ? (
          <>
            <svg
              className="domain-services-map__edges"
              width={size.width}
              height={size.height}
            >
              {edges.map((edge) => {
                const mx = (edge.x1 + edge.x2) / 2;
                const my = (edge.y1 + edge.y2) / 2;
                const dx = edge.x2 - edge.x1;
                const dy = edge.y2 - edge.y1;
                const len = Math.hypot(dx, dy) || 1;
                const ux = dx / len;
                const uy = dy / len;
                // Keep role pills just outside the oval, like Context Mapper.
                const fromAt = {
                  x: edge.x1 + ux * 22,
                  y: edge.y1 + uy * 22,
                };
                const toAt = {
                  x: edge.x2 - ux * 22,
                  y: edge.y2 - uy * 22,
                };
                const midW = edge.midLabel
                  ? Math.max(88, [...edge.midLabel].length * 8 + 20)
                  : 0;
                return (
                  <g key={edge.id}>
                    <line
                      x1={edge.x1}
                      y1={edge.y1}
                      x2={edge.x2}
                      y2={edge.y2}
                      className="domain-services-map__edge-hit"
                      onPointerEnter={() => setHoverEdgeId(edge.id)}
                      onPointerLeave={() =>
                        setHoverEdgeId((id) => (id === edge.id ? null : id))
                      }
                    />
                    <line
                      x1={edge.x1}
                      y1={edge.y1}
                      x2={edge.x2}
                      y2={edge.y2}
                      className="domain-services-map__edge"
                    />
                    {edge.fromRole ? (
                      <g>
                        <rect
                          x={fromAt.x - rolePillWidth(edge.fromRole) / 2}
                          y={fromAt.y - 10}
                          width={rolePillWidth(edge.fromRole)}
                          height={20}
                          rx={4}
                          className="domain-services-map__role-bg"
                        />
                        <text
                          x={fromAt.x}
                          y={fromAt.y + 4}
                          textAnchor="middle"
                          className="domain-services-map__role"
                        >
                          {edge.fromRole}
                        </text>
                      </g>
                    ) : null}
                    {edge.toRole ? (
                      <g>
                        <rect
                          x={toAt.x - rolePillWidth(edge.toRole) / 2}
                          y={toAt.y - 10}
                          width={rolePillWidth(edge.toRole)}
                          height={20}
                          rx={4}
                          className="domain-services-map__role-bg"
                        />
                        <text
                          x={toAt.x}
                          y={toAt.y + 4}
                          textAnchor="middle"
                          className="domain-services-map__role"
                        >
                          {edge.toRole}
                        </text>
                      </g>
                    ) : null}
                    {edge.midLabel ? (
                      <g>
                        <rect
                          x={mx - midW / 2}
                          y={my - 11}
                          width={midW}
                          height={22}
                          rx={3}
                          className="domain-services-map__edge-label-bg"
                        />
                        <text
                          x={mx}
                          y={my + 4}
                          textAnchor="middle"
                          className="domain-services-map__edge-label"
                        >
                          {edge.midLabel}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </svg>
            {boxes.map((box) => {
              const count =
                box.context.domain_object_count ??
                (box.context.domain_objects ?? []).length;
              return (
                <button
                  key={box.id}
                  type="button"
                  className="domain-services-map__oval"
                  style={{
                    ["--map-tone" as string]: box.tone,
                    width: box.w,
                    height: box.h,
                    left: box.cx - box.w / 2,
                    top: box.cy - box.h / 2,
                  }}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragRef.current = {
                      id: box.id,
                      originX: event.clientX,
                      originY: event.clientY,
                      startCx: box.cx,
                      startCy: box.cy,
                      moved: false,
                    };
                  }}
                  onClick={() => {
                    if (suppressClickRef.current) {
                      suppressClickRef.current = false;
                      return;
                    }
                    navigate(`/domain-services/contexts/${box.id}`);
                  }}
                >
                  <span className="domain-services-map__oval-title">
                    {box.context.display_name}
                  </span>
                  {count > 0 ? (
                    <span className="domain-services-map__oval-meta">
                      {t("editor.external.mapObjectCount", { count })}
                    </span>
                  ) : null}
                </button>
              );
            })}
            {hoverEdge?.description ? (
              <div
                className="domain-services-map__tooltip"
                style={{
                  left: (hoverEdge.x1 + hoverEdge.x2) / 2,
                  top: (hoverEdge.y1 + hoverEdge.y2) / 2 + 20,
                }}
              >
                {hoverEdge.description}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      {relations.length === 0 ? (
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
