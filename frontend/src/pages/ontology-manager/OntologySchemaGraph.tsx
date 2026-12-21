import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import {
  ArrowUpRight,
  Crosshair,
  Expand,
  RotateCcw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  LinkTypeResponse,
  ObjectTypeResponse,
} from "../../data/ontologyApi";
import type {
  OntologyActionTypeResponse,
  OntologyFunctionResponse,
} from "../../data/ontologyFunctionsApi";
import {
  buildOntologySchemaGraph,
  dragLogicAlong,
  graphDataForLayoutMode,
  zoomOntologySchemaGraph,
  type OntologySchemaLink,
  type OntologySchemaNode,
} from "../../graph/ontologySchemaGraphModel";
import { useDocumentTheme } from "../../hooks/useDocumentTheme";
import { nodeCard, paintNodeCard } from "./schemaGraphPaint";
import {
  kindColor,
  readSchemaGraphPalette,
  withAlpha,
} from "./schemaGraphTheme";

type LayoutMode =
  "schema" | "lr" | "rl" | "td" | "bu" | "radialout" | "radialin";

const LOGIC_LINK_ALPHA = 0.55;

/** An edge's endpoint is a node id, or — after the force graph has resolved it — the node itself. */
function endpointId(endpoint: string | OntologySchemaNode | undefined): string {
  return typeof endpoint === "object" && endpoint
    ? endpoint.id
    : String(endpoint ?? "");
}

export function OntologySchemaGraph({
  objectTypes,
  linkTypes,
  functions = [],
  actionTypes = [],
}: {
  objectTypes: ObjectTypeResponse[];
  linkTypes: LinkTypeResponse[];
  functions?: OntologyFunctionResponse[];
  actionTypes?: OntologyActionTypeResponse[];
}) {
  const { t: tExplore } = useTranslation("explore");
  const { t } = useTranslation("objectExplorer");
  const navigate = useNavigate();
  const theme = useDocumentTheme();
  const palette = useMemo(() => readSchemaGraphPalette(theme), [theme]);
  const graphRef = useRef<
    ForceGraphMethods<OntologySchemaNode, OntologySchemaLink> | undefined
  >(undefined);
  const graphContainerRef = useRef<HTMLDivElement>(null);
  const [graphSize, setGraphSize] = useState({ width: 0, height: 0 });
  /* The canvas takes whatever height is left under the page header: a fixed `100vh - 13rem` was taller than that,
     so the bottom row of types sat below the fold and read as cut off. */
  const [canvasHeight, setCanvasHeight] = useState<number | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("schema");
  /* Schema-only by default; overlays are opt-in so the first view stays readable. */
  const [showActions, setShowActions] = useState(false);
  const [showFunctions, setShowFunctions] = useState(false);
  /* Clicking a node picks it (and lights its neighbourhood); the card then opens it — a click is not a navigation. */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const baseGraphData = useMemo(
    () => buildOntologySchemaGraph(objectTypes, linkTypes),
    [objectTypes, linkTypes],
  );

  const graphData = useMemo(
    () =>
      graphDataForLayoutMode(baseGraphData, layoutMode, {
        showActions,
        showFunctions,
        actions: actionTypes,
        functions,
        linkTypes,
      }),
    [
      baseGraphData,
      layoutMode,
      showActions,
      showFunctions,
      actionTypes,
      functions,
      linkTypes,
    ],
  );

  const selectedNode = useMemo(
    () => graphData.nodes.find((node) => node.id === selectedId) ?? null,
    [graphData.nodes, selectedId],
  );

  /* The selected node and its one-hop neighbours: the rest of the graph fades so a path can be read. */
  const neighbourhood = useMemo(() => {
    if (!selectedId) return null;
    const ids = new Set<string>([selectedId]);
    for (const link of graphData.links) {
      const source = endpointId(link.source);
      const target = endpointId(link.target);
      if (source === selectedId) ids.add(target);
      if (target === selectedId) ids.add(source);
    }
    return ids;
  }, [graphData.links, selectedId]);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return graphData.nodes
      .filter((node) => node.name.toLowerCase().includes(needle))
      .slice(0, 8);
  }, [graphData.nodes, query]);

  useEffect(() => {
    const el = graphContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setGraphSize({ width: Math.round(width), height: Math.round(height) });
      }
    });
    ro.observe(el);
    const fitToViewport = () => {
      const top = el.getBoundingClientRect().top;
      setCanvasHeight(Math.max(360, Math.round(window.innerHeight - top - 24)));
    };
    fitToViewport();
    window.addEventListener("resize", fitToViewport);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fitToViewport);
    };
  }, []);

  const fitView = useCallback(() => {
    const g = graphRef.current;
    if (!g) return;
    zoomOntologySchemaGraph(g);
  }, []);

  useEffect(() => {
    if (graphSize.width <= 0 || graphSize.height <= 0) return;
    const timer = window.setTimeout(fitView, 80);
    return () => window.clearTimeout(timer);
  }, [graphSize.width, graphSize.height, graphData, layoutMode, fitView]);

  const zoomIn = useCallback(() => {
    const g = graphRef.current;
    if (g?.zoom) g.zoom(g.zoom() * 1.3, 200);
  }, []);

  const zoomOut = useCallback(() => {
    const g = graphRef.current;
    if (g?.zoom) g.zoom(g.zoom() / 1.3, 200);
  }, []);

  const centerView = useCallback(() => {
    graphRef.current?.centerAt?.(0, 0, 200);
  }, []);

  const focusNode = useCallback((node: OntologySchemaNode) => {
    setSelectedId(node.id);
    setQuery("");
    const g = graphRef.current;
    if (g && node.fx != null && node.fy != null) {
      g.centerAt?.(node.fx, node.fy, 400);
      g.zoom?.(1.2, 400);
    }
  }, []);

  const openSelected = useCallback(() => {
    if (!selectedNode) return;
    const kind = selectedNode.kind ?? "object";
    if (kind === "action")
      void navigate(`/ontology-manager/action-types/${selectedNode.id}`);
    else if (kind === "function")
      void navigate(`/ontology-manager/functions/${selectedNode.id}`);
    else void navigate(`/ontology-manager/object-types/${selectedNode.id}`);
  }, [navigate, selectedNode]);

  if (graphData.nodes.length === 0) {
    return (
      <p className="ontology-graph-empty">{tExplore("ontology.graphEmpty")}</p>
    );
  }

  const kindLabel = (kind: string | undefined) => {
    if (kind === "action") return tExplore("ontology.graphNodeAction");
    if (kind === "function") return tExplore("ontology.graphNodeFunction");
    return tExplore("ontology.graphLegendObject");
  };

  return (
    <div className="ontology-graph-wrap">
      <div className="ontology-graph-toolbar">
        <div className="ontology-graph-search">
          <Search
            size={14}
            aria-hidden
            className="ontology-graph-search__icon"
          />
          <input
            className="ds-control ds-control--compact ontology-graph-search__input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tExplore("ontology.graphSearch")}
            aria-label={tExplore("ontology.graphSearch")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matches.length > 0)
                focusNode(matches[0]);
              if (e.key === "Escape") setQuery("");
            }}
          />
          {query ? (
            <button
              type="button"
              className="ds-icon-button ontology-graph-search__clear"
              aria-label={tExplore("ontology.graphSearchClear")}
              onClick={() => setQuery("")}
            >
              <X size={12} aria-hidden />
            </button>
          ) : null}
          {query.trim() && matches.length > 0 ? (
            <ul className="ontology-graph-search__matches" role="listbox">
              {matches.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => focusNode(node)}
                  >
                    <span
                      className="ontology-graph-legend__dot"
                      style={{ background: kindColor(palette, node.kind) }}
                      aria-hidden
                    />
                    {node.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {query.trim() && matches.length === 0 ? (
            <p className="ontology-graph-search__none">
              {tExplore("ontology.graphSearchNone")}
            </p>
          ) : null}
        </div>
        <label className="ontology-graph-layer">
          <input
            type="checkbox"
            className="ds-checkbox"
            checked={showActions}
            onChange={(e) => setShowActions(e.target.checked)}
          />
          {tExplore("ontology.graphShowActions")}
        </label>
        <label className="ontology-graph-layer">
          <input
            type="checkbox"
            className="ds-checkbox"
            checked={showFunctions}
            onChange={(e) => setShowFunctions(e.target.checked)}
          />
          {tExplore("ontology.graphShowFunctions")}
        </label>
        <div className="ontology-graph-legend">
          <span className="ontology-graph-legend__item">
            <span
              className="ontology-graph-legend__dot"
              style={{ background: palette.objectColor }}
              aria-hidden
            />
            {tExplore("ontology.graphLegendObject")}
          </span>
          <span className="ontology-graph-legend__item">
            <span className="ontology-graph-legend__line" aria-hidden />
            {tExplore("ontology.graphLegendLink")}
          </span>
        </div>
      </div>
      <p className="ontology-graph-hint">{tExplore("ontology.graphHint")}</p>
      <div
        ref={graphContainerRef}
        className="ontology-graph-canvas"
        style={canvasHeight ? { height: canvasHeight } : undefined}
      >
        <div className="ds-graph-layout-controls">
          {/* ds-control-exempt: compact `.ds-graph-layout-select`: a toolbar control, not a form field */}
          <select
            className="ds-graph-layout-select"
            value={layoutMode}
            onChange={(e) => setLayoutMode(e.target.value as LayoutMode)}
            title={t("layoutMode")}
            aria-label={t("layoutMode")}
          >
            <option value="schema">{tExplore("ontology.layoutSchema")}</option>
            <option value="lr">{t("layoutLr")}</option>
            <option value="rl">{t("layoutRl")}</option>
            <option value="td">{t("layoutTd")}</option>
            <option value="bu">{t("layoutBu")}</option>
            <option value="radialout">{t("layoutRadialOut")}</option>
            <option value="radialin">{t("layoutRadialIn")}</option>
          </select>
          <button
            type="button"
            className="ds-graph-control-btn"
            onClick={fitView}
            title={t("reheatLayout")}
            aria-label={t("reheatLayout")}
          >
            <RotateCcw size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="ds-graph-control-btn"
            onClick={centerView}
            title={t("centerView")}
            aria-label={t("centerView")}
          >
            <Crosshair size={16} aria-hidden />
          </button>
        </div>
        <div className="ds-graph-controls">
          <button
            type="button"
            className="ds-graph-control-btn"
            onClick={zoomIn}
            title={t("zoomIn")}
            aria-label={t("zoomIn")}
          >
            <ZoomIn size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="ds-graph-control-btn"
            onClick={zoomOut}
            title={t("zoomOut")}
            aria-label={t("zoomOut")}
          >
            <ZoomOut size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="ds-graph-control-btn"
            onClick={fitView}
            title={t("zoomToFit")}
            aria-label={t("zoomToFit")}
          >
            <Expand size={16} aria-hidden />
          </button>
        </div>
        {selectedNode ? (
          <aside className="ontology-graph-card" aria-label={selectedNode.name}>
            <span className="ontology-graph-card__kind">
              <span
                className="ontology-graph-legend__dot"
                style={{ background: kindColor(palette, selectedNode.kind) }}
                aria-hidden
              />
              {kindLabel(selectedNode.kind)}
            </span>
            <h3 className="ontology-graph-card__name">{selectedNode.name}</h3>
            {selectedNode.kind === "object" || !selectedNode.kind ? (
              <p className="ontology-graph-card__meta">
                {tExplore("ontology.instanceCount", {
                  count: selectedNode.instanceCount,
                })}
              </p>
            ) : null}
            {selectedNode.description ? (
              <p className="ontology-graph-card__desc">
                {selectedNode.description}
              </p>
            ) : null}
            <div className="ontology-graph-card__actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={openSelected}
              >
                {tExplore("ontology.graphOpen")}
                <ArrowUpRight size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="ds-icon-button"
                aria-label={tExplore("ontology.graphClose")}
                onClick={() => setSelectedId(null)}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          </aside>
        ) : null}
        {graphSize.width > 0 && graphSize.height > 0 ? (
          <ForceGraph2D
            key={`${layoutMode}-${showActions}-${showFunctions}`}
            ref={graphRef}
            graphData={graphData}
            width={graphSize.width}
            height={graphSize.height}
            cooldownTicks={0}
            warmupTicks={0}
            backgroundColor="transparent"
            nodeLabel={(n) => {
              const node = n as OntologySchemaNode;
              const kind = node.kind ?? "object";
              if (kind === "action")
                return `${node.name}\n${tExplore("ontology.graphNodeAction")}`;
              if (kind === "function")
                return `${node.name}\n${tExplore("ontology.graphNodeFunction")}`;
              return `${node.name}\n${tExplore("ontology.instanceCount", { count: node.instanceCount })}`;
            }}
            linkLabel={(l) => {
              const link = l as OntologySchemaLink;
              const kind = link.kind ?? "linkType";
              if (kind === "appliesTo")
                return tExplore("ontology.graphEdgeAppliesTo");
              if (kind === "affiliatedWith")
                return tExplore("ontology.graphEdgeAffiliated");
              if (kind === "bindsFunction")
                return tExplore("ontology.graphEdgeBinds");
              return `${link.name ?? ""} (${link.cardinality ?? ""})`;
            }}
            onNodeDrag={(n, translate) => {
              dragLogicAlong(
                graphData.nodes,
                graphData.links,
                String(n.id ?? ""),
                translate.x,
                translate.y,
              );
            }}
            onNodeClick={(n) => {
              const node = n as OntologySchemaNode;
              setSelectedId(node.id);
            }}
            onBackgroundClick={() => setSelectedId(null)}
            onLinkClick={(l) => {
              const link = l as OntologySchemaLink;
              if ((link.kind ?? "linkType") !== "linkType") return;
              void navigate(`/ontology-manager/link-types/${link.id}`);
            }}
            nodePointerAreaPaint={(node, color, ctx, globalScale) => {
              const n = node as OntologySchemaNode & { x?: number; y?: number };
              const kind = n.kind ?? "object";
              const label = (n.name ?? n.id ?? "").slice(0, 24);
              const subtitle =
                kind === "object"
                  ? tExplore("ontology.instanceCount", {
                      count: n.instanceCount,
                    })
                  : "";
              /* Same card geometry as the visible one: the hit box used to be drawn 1/globalScale smaller than the
                 card and without a fresh path, so every box ended up in the last node's colour and only that node
                 could be dragged. */
              const card = nodeCard(ctx, label, subtitle, globalScale);
              const x = (n.x ?? 0) - card.width / 2;
              const y = (n.y ?? 0) - card.height / 2;
              ctx.beginPath();
              if (typeof ctx.roundRect === "function")
                ctx.roundRect(x, y, card.width, card.height, 5 / globalScale);
              else ctx.rect(x, y, card.width, card.height);
              ctx.fillStyle = color;
              ctx.fill();
            }}
            nodeCanvasObject={(node, ctx, globalScale) => {
              const n = node as OntologySchemaNode & { x?: number; y?: number };
              const kind = n.kind ?? "object";
              const label = (n.name ?? n.id ?? t("nodeFallback")).slice(0, 24);
              const subtitle =
                kind === "object"
                  ? tExplore("ontology.instanceCount", {
                      count: n.instanceCount,
                    })
                  : "";
              const card = nodeCard(ctx, label, subtitle, globalScale);
              paintNodeCard(
                ctx,
                n,
                card,
                palette,
                {
                  selected: n.id === selectedId,
                  dimmed: Boolean(neighbourhood) && !neighbourhood?.has(n.id),
                },
                globalScale,
              );
            }}
            linkColor={(link) => {
              const l = link as OntologySchemaLink;
              const kind = l.kind ?? "linkType";
              const neutral =
                kind === "linkType"
                  ? palette.borderStrong
                  : withAlpha(palette.muted, LOGIC_LINK_ALPHA);
              if (!selectedId) return neutral;
              const incident =
                endpointId(l.source) === selectedId ||
                endpointId(l.target) === selectedId;
              return incident
                ? palette.accent
                : withAlpha(palette.border, 0.35);
            }}
            linkWidth={(link) => {
              const l = link as OntologySchemaLink;
              if (selectedId) {
                const incident =
                  endpointId(l.source) === selectedId ||
                  endpointId(l.target) === selectedId;
                return incident ? 2 : 1;
              }
              return (l.kind ?? "linkType") === "linkType" ? 1.25 : 1;
            }}
            linkDirectionalArrowLength={5}
            linkDirectionalArrowRelPos={1}
            linkCurvature={(link) =>
              ((link as OntologySchemaLink).kind ?? "linkType") === "linkType"
                ? 0
                : 0.15
            }
          />
        ) : null}
      </div>
    </div>
  );
}
