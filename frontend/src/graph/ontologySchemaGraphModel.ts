import type { LinkTypeResponse, ObjectTypeResponse } from "../data/ontologyApi";
import type {
  OntologyActionTypeResponse,
  OntologyFunctionResponse,
} from "../data/ontologyFunctionsApi";

export type OntologySchemaNodeKind = "object" | "action" | "function";
export type OntologySchemaLinkKind =
  "linkType" | "appliesTo" | "bindsFunction" | "affiliatedWith";

export type OntologySchemaNode = {
  id: string;
  name: string;
  instanceCount: number;
  kind?: OntologySchemaNodeKind;
  /** The type's own description, for the card that opens when a node is selected. */
  description?: string | null;
  fx?: number;
  fy?: number;
  x?: number;
  y?: number;
};

export type OntologySchemaLink = {
  id: string;
  source: string;
  target: string;
  name: string;
  cardinality: string;
  kind?: OntologySchemaLinkKind;
};

export type OntologySchemaGraphData = {
  nodes: OntologySchemaNode[];
  links: OntologySchemaLink[];
};

export type OntologyLogicLayerOptions = {
  showActions?: boolean;
  showFunctions?: boolean;
  actions?: OntologyActionTypeResponse[];
  functions?: OntologyFunctionResponse[];
  /** Used to resolve Function schema link_type refs to endpoint object types. */
  linkTypes?: LinkTypeResponse[];
};

export type OntologyLayoutMode =
  "schema" | "lr" | "rl" | "td" | "bu" | "radialout" | "radialin";

const LAYER_SPACING = 480;
const NODE_SPACING = 180;
const COMPONENT_GAP = 300;
const ORPHAN_GAP = 180;
/* Wide enough for a two-line card at the zoom a fit produces — 200 overlapped 「毛利产品」with its neighbour. */
const ORPHAN_SPACING = 260;
const RADIAL_BASE = 100;
const RADIAL_RING = 140;

function linkedNodeIds(links: OntologySchemaLink[]): Set<string> {
  const linked = new Set<string>();
  for (const l of links) {
    linked.add(l.source);
    linked.add(l.target);
  }
  return linked;
}

function findComponents(
  nodeIds: Set<string>,
  links: OntologySchemaLink[],
): string[][] {
  const adj = new Map<string, Set<string>>();
  for (const id of nodeIds) adj.set(id, new Set());
  for (const l of links) {
    if (!nodeIds.has(l.source) || !nodeIds.has(l.target)) continue;
    adj.get(l.source)!.add(l.target);
    adj.get(l.target)!.add(l.source);
  }

  const components: string[][] = [];
  const seen = new Set<string>();
  for (const id of nodeIds) {
    if (seen.has(id)) continue;
    const comp: string[] = [];
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      comp.push(cur);
      for (const next of adj.get(cur) ?? []) {
        if (!seen.has(next)) stack.push(next);
      }
    }
    components.push(comp);
  }
  return components;
}

/** Longest-path layering along directed edges (source → target). */
function assignDirectedLayers(
  nodeIds: Set<string>,
  links: OntologySchemaLink[],
): string[][] {
  const layerOf = new Map<string, number>();
  for (const id of nodeIds) layerOf.set(id, 0);

  let changed = true;
  while (changed) {
    changed = false;
    for (const l of links) {
      if (!nodeIds.has(l.source) || !nodeIds.has(l.target)) continue;
      const next = (layerOf.get(l.source) ?? 0) + 1;
      if (next > (layerOf.get(l.target) ?? 0)) {
        layerOf.set(l.target, next);
        changed = true;
      }
    }
  }

  const maxLayer = Math.max(0, ...layerOf.values());
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of nodeIds) {
    layers[layerOf.get(id) ?? 0]!.push(id);
  }
  return layers;
}

function orderLayerNodes(
  layers: string[][],
  links: OntologySchemaLink[],
): void {
  const prevPos = new Map<string, number>();
  layers[0]?.forEach((id, i) => prevPos.set(id, i));

  for (let li = 1; li < layers.length; li++) {
    const prev = layers[li - 1]!;
    const layer = layers[li]!;
    const scored = layer.map((id) => {
      const neighbors = links
        .filter((l) => l.target === id && prev.includes(l.source))
        .map((l) => prevPos.get(l.source))
        .filter((v): v is number => v != null);
      const score =
        neighbors.length > 0
          ? neighbors.reduce((a, b) => a + b, 0) / neighbors.length
          : layer.indexOf(id);
      return { id, score };
    });
    scored.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id));
    layers[li] = scored.map((s) => s.id);
    layers[li]!.forEach((id, i) => prevPos.set(id, i));
  }
}

type LocalPos = { id: string; x: number; y: number };

function layoutComponentLocal(
  compIds: string[],
  compLinks: OntologySchemaLink[],
  mode: OntologyLayoutMode,
): LocalPos[] {
  const compSet = new Set(compIds);
  const layers = assignDirectedLayers(compSet, compLinks);
  orderLayerNodes(layers, compLinks);

  const direction = mode === "schema" ? "lr" : mode;
  const positions: LocalPos[] = [];

  if (direction === "radialout" || direction === "radialin") {
    const maxLayer = Math.max(0, layers.length - 1);
    layers.forEach((layer, layerIndex) => {
      const radius =
        direction === "radialout"
          ? RADIAL_BASE + layerIndex * RADIAL_RING
          : RADIAL_BASE + (maxLayer - layerIndex) * RADIAL_RING;
      layer.forEach((nodeId, rowIndex) => {
        const angle =
          (2 * Math.PI * rowIndex) / Math.max(1, layer.length) - Math.PI / 2;
        positions.push({
          id: nodeId,
          x: radius * Math.cos(angle),
          y: radius * Math.sin(angle),
        });
      });
    });
    return positions;
  }

  layers.forEach((layer, layerIndex) => {
    layer.forEach((nodeId, rowIndex) => {
      const centered = rowIndex - (layer.length - 1) / 2;
      let x = 0;
      let y = 0;
      switch (direction) {
        case "lr":
          x = layerIndex * LAYER_SPACING;
          y = centered * NODE_SPACING;
          break;
        case "rl":
          x = (layers.length - 1 - layerIndex) * LAYER_SPACING;
          y = centered * NODE_SPACING;
          break;
        case "td":
          x = centered * NODE_SPACING;
          y = layerIndex * LAYER_SPACING;
          break;
        case "bu":
          x = centered * NODE_SPACING;
          y = (layers.length - 1 - layerIndex) * LAYER_SPACING;
          break;
        default:
          x = layerIndex * LAYER_SPACING;
          y = centered * NODE_SPACING;
      }
      positions.push({ id: nodeId, x, y });
    });
  });

  return positions;
}

function componentBounds(positions: LocalPos[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const xs = positions.map((p) => p.x);
  const ys = positions.map((p) => p.y);
  return {
    minX: Math.min(...xs, 0),
    maxX: Math.max(...xs, 0),
    minY: Math.min(...ys, 0),
    maxY: Math.max(...ys, 0),
  };
}

/** How many columns to use when packing disconnected type groups onto the canvas. */
function componentGridColumns(count: number): number {
  if (count <= 1) return 1;
  if (count === 2) return 2;
  if (count <= 4) return 2;
  if (count <= 6) return 3;
  if (count <= 9) return 3;
  return Math.ceil(Math.sqrt(count));
}

export function layoutOntologyGraph(
  nodes: OntologySchemaNode[],
  links: OntologySchemaLink[],
  mode: OntologyLayoutMode,
): void {
  for (const n of nodes) {
    delete n.fx;
    delete n.fy;
  }

  const linked = linkedNodeIds(links);
  const linkedIds = new Set(
    [...linked].filter((id) => nodes.some((n) => n.id === id)),
  );
  const components = findComponents(linkedIds, links).sort(
    (a, b) => b.length - a.length,
  );

  type Packed = {
    local: LocalPos[];
    width: number;
    height: number;
  };

  const packed: Packed[] = components.map((compIds) => {
    const compSet = new Set(compIds);
    const compLinks = links.filter(
      (l) => compSet.has(l.source) && compSet.has(l.target),
    );
    const localRaw = layoutComponentLocal(compIds, compLinks, mode);
    const bounds = componentBounds(localRaw);
    const local = localRaw.map((p) => ({
      id: p.id,
      x: p.x - bounds.minX,
      y: p.y - bounds.minY,
    }));
    return {
      local,
      width: Math.max(1, bounds.maxX - bounds.minX),
      height: Math.max(1, bounds.maxY - bounds.minY),
    };
  });

  // Spread disconnected ontology groups across a 2D grid (not a single vertical stack).
  const cols = componentGridColumns(packed.length);
  const rows = Math.max(1, Math.ceil(packed.length / cols));
  const colWidths = Array.from({ length: cols }, () => 0);
  const rowHeights = Array.from({ length: rows }, () => 0);
  packed.forEach((p, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colWidths[c] = Math.max(colWidths[c]!, p.width);
    rowHeights[r] = Math.max(rowHeights[r]!, p.height);
  });

  const colOriginX: number[] = [];
  let xCursor = 0;
  for (let c = 0; c < cols; c++) {
    colOriginX[c] = xCursor;
    xCursor += colWidths[c]! + COMPONENT_GAP;
  }
  const rowOriginY: number[] = [];
  let yCursor = 0;
  for (let r = 0; r < rows; r++) {
    rowOriginY[r] = yCursor;
    yCursor += rowHeights[r]! + COMPONENT_GAP;
  }

  packed.forEach((p, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    // Center each group inside its grid cell so small clusters do not hug the top-left.
    const cellW = colWidths[c]!;
    const cellH = rowHeights[r]!;
    const ox = colOriginX[c]! + (cellW - p.width) / 2;
    const oy = rowOriginY[r]! + (cellH - p.height) / 2;
    for (const pos of p.local) {
      const node = nodes.find((n) => n.id === pos.id);
      if (!node) continue;
      node.fx = pos.x + ox;
      node.fy = pos.y + oy;
    }
  });

  const positioned = nodes.filter((n) => n.fx != null && linkedIds.has(n.id));
  if (positioned.length > 0) {
    const cx =
      positioned.reduce((s, n) => s + (n.fx ?? 0), 0) / positioned.length;
    const cy =
      positioned.reduce((s, n) => s + (n.fy ?? 0), 0) / positioned.length;
    for (const n of positioned) {
      n.fx = (n.fx ?? 0) - cx;
      n.fy = (n.fy ?? 0) - cy;
    }
  }

  const orphans = nodes.filter((n) => !linked.has(n.id));
  if (orphans.length > 0) {
    const maxY = Math.max(
      ...nodes.filter((n) => n.fy != null).map((n) => n.fy ?? 0),
      0,
    );
    const orphanY = maxY + ORPHAN_GAP;
    // Spread orphans in a row (or short multi-row) under the grid, not as another skinny column.
    const orphanCols = Math.min(orphans.length, Math.max(cols, 3));
    orphans.forEach((node, index) => {
      const c = index % orphanCols;
      const r = Math.floor(index / orphanCols);
      const rowLen = Math.min(orphanCols, orphans.length - r * orphanCols);
      const startX = -((rowLen - 1) * ORPHAN_SPACING) / 2;
      node.fx = startX + c * ORPHAN_SPACING;
      node.fy = orphanY + r * ORPHAN_SPACING;
    });
  }
}

export function buildOntologySchemaGraph(
  objectTypes: ObjectTypeResponse[],
  linkTypes: LinkTypeResponse[],
): OntologySchemaGraphData {
  const nodes: OntologySchemaNode[] = objectTypes.map((ot) => ({
    id: ot.id,
    name: ot.name,
    instanceCount: ot.instance_count,
    kind: "object",
    description: ot.description ?? null,
  }));

  const nodeIds = new Set(nodes.map((n) => n.id));
  const links: OntologySchemaLink[] = [];
  for (const lt of linkTypes) {
    if (lt.source_object_type_id === lt.target_object_type_id) {
      continue;
    }
    if (
      !nodeIds.has(lt.source_object_type_id) ||
      !nodeIds.has(lt.target_object_type_id)
    ) {
      continue;
    }
    links.push({
      id: lt.id,
      source: lt.source_object_type_id,
      target: lt.target_object_type_id,
      name: lt.name,
      cardinality: lt.cardinality,
      kind: "linkType",
    });
  }

  return { nodes, links };
}

function linkEndpointId(endpoint: string | OntologySchemaNode): string {
  return typeof endpoint === "object" ? endpoint.id : endpoint;
}

/**
 * The Action / Function nodes attached to the object types, and the edges that say how.
 *
 * They are added to the graph **before** layout and take part in the same directed layers as the schema: the edge runs
 * out of the object type to the action / function, so the logic lands in the next column to the right — expansion goes
 * one way (type → action → function), not scattered around the host.
 */
export function attachLogicOverlay(
  schemaLaidOut: OntologySchemaGraphData,
  options: OntologyLogicLayerOptions,
): OntologySchemaGraphData {
  const showActions = Boolean(options.showActions);
  const showFunctions = Boolean(options.showFunctions);
  if (!showActions && !showFunctions) return schemaLaidOut;

  const nodes = [...schemaLaidOut.nodes];
  const links = [...schemaLaidOut.links];
  const otById = new Map(
    nodes
      .filter((n) => (n.kind ?? "object") === "object")
      .map((n) => [n.id, n]),
  );
  const nodeIds = new Set(nodes.map((n) => n.id));

  const addLogicNode = (node: OntologySchemaNode) => {
    if (nodeIds.has(node.id)) return;
    nodeIds.add(node.id);
    nodes.push(node);
  };

  if (showActions) {
    for (const action of options.actions ?? []) {
      if (!otById.has(action.object_type_id)) continue;
      addLogicNode({
        id: action.id,
        name: action.display_name,
        instanceCount: 0,
        kind: "action",
      });
      links.push({
        id: `action-applies-${action.id}`,
        source: action.object_type_id,
        target: action.id,
        name: action.api_name,
        cardinality: "applies-to",
        kind: "appliesTo",
      });
    }
  }

  if (showFunctions) {
    const functions = options.functions ?? [];
    const fnById = new Map(functions.map((fn) => [fn.id, fn]));
    const otByName = new Map(
      [...otById.values()].map((n) => [n.name, n.id] as const),
    );
    // Prefer live objectTypes names from overlay hosts (id→name already on nodes).
    const linkTypes = options.linkTypes ?? [];

    const relatedOtIdsForFn = (fn: OntologyFunctionResponse): string[] => {
      const ids = new Set<string>();
      if (fn.object_type_id && otById.has(fn.object_type_id)) {
        ids.add(fn.object_type_id);
      }
      for (const name of fn.schema_relations?.object_type_names ?? []) {
        const otId = otByName.get(name);
        if (otId) ids.add(otId);
      }
      for (const ltName of fn.schema_relations?.link_type_names ?? []) {
        const lt = linkTypes.find((row) => row.name === ltName);
        if (!lt) continue;
        if (otById.has(lt.source_object_type_id))
          ids.add(lt.source_object_type_id);
        if (otById.has(lt.target_object_type_id))
          ids.add(lt.target_object_type_id);
      }
      return [...ids];
    };

    for (const fn of functions) {
      const related = relatedOtIdsForFn(fn);
      if (related.length === 0) continue;
      if (!nodeIds.has(fn.id)) {
        addLogicNode({
          id: fn.id,
          name: fn.display_name,
          instanceCount: 0,
          kind: "function",
        });
      }
      for (const otId of related) {
        links.push({
          id: `fn-ref-${fn.id}-${otId}`,
          source: otId,
          target: fn.id,
          name: fn.api_name,
          cardinality: "schema-ref",
          kind: "affiliatedWith",
        });
      }
    }

    if (showActions) {
      for (const action of options.actions ?? []) {
        if (!action.function_id || !otById.has(action.object_type_id)) continue;
        const fn = fnById.get(action.function_id);
        if (!fn) continue;
        if (!nodeIds.has(fn.id)) {
          addLogicNode({
            id: fn.id,
            name: fn.display_name,
            instanceCount: 0,
            kind: "function",
          });
        }
        if (nodeIds.has(action.id) && nodeIds.has(fn.id)) {
          links.push({
            id: `action-binds-${action.id}-${fn.id}`,
            source: action.id,
            target: fn.id,
            name: "binds",
            cardinality: "binds",
            kind: "bindsFunction",
          });
        }
      }
    }
  }

  return { nodes, links };
}

/**
 * Move the logic hanging off a dragged node (type → actions → functions) by the same delta, so a block moves as a
 * whole instead of one card sliding out from under its own edges.
 */
export function dragLogicAlong(
  nodes: OntologySchemaNode[],
  links: OntologySchemaLink[],
  draggedId: string,
  dx: number,
  dy: number,
): void {
  if (!draggedId || (!dx && !dy)) return;
  const children = new Map<string, string[]>();
  for (const link of links) {
    if ((link.kind ?? "linkType") === "linkType") continue;
    const source = linkEndpointId(link.source as string | OntologySchemaNode);
    const target = linkEndpointId(link.target as string | OntologySchemaNode);
    const list = children.get(source) ?? [];
    list.push(target);
    children.set(source, list);
  }
  const moved = new Set<string>();
  const queue = [...(children.get(draggedId) ?? [])];
  while (queue.length > 0) {
    const next = queue.pop()!;
    if (moved.has(next)) continue;
    moved.add(next);
    queue.push(...(children.get(next) ?? []));
  }
  if (moved.size === 0) return;
  for (const node of nodes) {
    if (!moved.has(node.id)) continue;
    node.x = (node.x ?? node.fx ?? 0) + dx;
    node.y = (node.y ?? node.fy ?? 0) + dy;
    node.fx = node.x;
    node.fy = node.y;
  }
}

/** Fresh graph payload for ForceGraph2D — avoids stale link→node refs after layout switches. */
export function graphDataForLayoutMode(
  data: OntologySchemaGraphData,
  layoutMode: string,
  logic?: OntologyLogicLayerOptions,
): OntologySchemaGraphData {
  const mode = (
    layoutMode === "schema" ? "schema" : layoutMode
  ) as OntologyLayoutMode;
  const schemaNodes = data.nodes.filter(
    (n) => (n.kind ?? "object") === "object",
  );
  const schemaLinks = data.links.filter(
    (l) => (l.kind ?? "linkType") === "linkType",
  );

  const nodes: OntologySchemaNode[] = schemaNodes.map((n) => ({
    id: n.id,
    name: n.name,
    instanceCount: n.instanceCount,
    kind: "object" as const,
    description: n.description ?? null,
  }));
  const links = schemaLinks.map((l) => ({
    id: l.id,
    name: l.name,
    cardinality: l.cardinality,
    kind: "linkType" as const,
    source: linkEndpointId(l.source as string | OntologySchemaNode),
    target: linkEndpointId(l.target as string | OntologySchemaNode),
  }));

  /* Logic nodes join the same layout: their edges point at their object type, so the directed layering puts them in
     the columns to the left of it — expansion goes one way, and the grid packing counts them in the component. */
  const withLogic = attachLogicOverlay({ nodes, links }, logic ?? {});
  layoutOntologyGraph(withLogic.nodes, withLogic.links, mode);

  for (const n of withLogic.nodes) {
    if (n.fx != null && n.fy != null) {
      (n as OntologySchemaNode & { x?: number; y?: number }).x = n.fx;
      (n as OntologySchemaNode & { x?: number; y?: number }).y = n.fy;
    }
  }

  return withLogic;
}

export const ONTOLOGY_SCHEMA_NODE_COLORS = [
  "#4f46e5",
  "#059669",
  "#dc2626",
  "#d97706",
  "#7c3aed",
  "#0d9488",
  "#be185d",
  "#2563eb",
  "#16a34a",
  "#ea580c",
] as const;

export function ontologySchemaNodeColor(index: number): string {
  return ONTOLOGY_SCHEMA_NODE_COLORS[
    index % ONTOLOGY_SCHEMA_NODE_COLORS.length
  ];
}

export function zoomOntologySchemaGraph(
  g: { zoomToFit?: (ms?: number, padding?: number) => void },
  durationMs = 400,
  padding = 48,
): void {
  g.zoomToFit?.(durationMs, padding);
}
