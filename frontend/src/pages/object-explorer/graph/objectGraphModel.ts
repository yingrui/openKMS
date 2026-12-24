/* The object graph the canvas holds: nodes are object instances, edges are links.
 *
 * Pure functions over a plain snapshot ({ nodes: {...}, edges: {...} }) so that undoing is just keeping an older
 * snapshot, and so the rules (key shape, direction, dedupe) can be tested without a canvas.
 */
import type { ObjectLinkGroup } from '../../../data/ontologyApi';

export type GraphNodeRecord = {
  key: string;
  typeId: string;
  objectId: string;
  label: string;
  /** The object's properties, when known — the derived-value dot and the Selection tab read them. */
  data?: Record<string, unknown>;
};

export type GraphEdgeRecord = {
  key: string;
  linkTypeId: string;
  name: string;
  source: string;
  target: string;
};

export type GraphSnapshot = {
  nodes: Record<string, GraphNodeRecord>;
  edges: Record<string, GraphEdgeRecord>;
};

export const EMPTY_GRAPH: GraphSnapshot = { nodes: {}, edges: {} };

/** `typeId:objectId` — objectId is already URL-quoted by the API, so a bare `:` cannot appear inside it. */
export function nodeKey(typeId: string, objectId: string): string {
  return `${typeId}:${objectId}`;
}

/** Direction is part of the key: A → B and B → A by the same link type are two different links. */
export function edgeKey(linkTypeId: string, source: string, target: string): string {
  return `${linkTypeId}|${source}|${target}`;
}

/** The name a node shows: the type's display property, else `name`, else the object id. */
export function objectLabel(
  data: Record<string, unknown> | undefined,
  displayProperty: string | null | undefined,
  objectId: string
): string {
  if (data) {
    if (displayProperty) {
      const value = data[displayProperty];
      if (value !== null && value !== undefined && value !== '') return String(value);
    }
    const name = data.name;
    if (typeof name === 'string' && name !== '') return name;
  }
  return objectId;
}

export type AddResult = { graph: GraphSnapshot; addedNodes: number; addedEdges: number };

/** Add one object as a node. An existing node is left alone (its data is already there). */
export function addNode(graph: GraphSnapshot, node: GraphNodeRecord): AddResult {
  if (graph.nodes[node.key]) return { graph, addedNodes: 0, addedEdges: 0 };
  return {
    graph: { ...graph, nodes: { ...graph.nodes, [node.key]: node } },
    addedNodes: 1,
    addedEdges: 0,
  };
}

/**
 * Add one neighbour group of `sourceKey`: its objects as nodes and a link per object, directed as the ontology says.
 * `direction === 'in'` means the neighbour points at the source, so the edge runs neighbour → source.
 */
export function addNeighbourGroup(
  graph: GraphSnapshot,
  sourceKey: string,
  group: ObjectLinkGroup
): AddResult {
  let nodes = graph.nodes;
  let edges = graph.edges;
  let addedNodes = 0;
  let addedEdges = 0;
  for (const object of group.objects) {
    const targetKey = nodeKey(group.target_type_id, object.id);
    if (!nodes[targetKey]) {
      nodes = {
        ...nodes,
        [targetKey]: {
          key: targetKey,
          typeId: group.target_type_id,
          objectId: object.id,
          label: object.label || object.id,
          data: object.data,
        },
      };
      addedNodes += 1;
    }
    const source = group.direction === 'out' ? sourceKey : targetKey;
    const target = group.direction === 'out' ? targetKey : sourceKey;
    const key = edgeKey(group.link_type_id, source, target);
    if (!edges[key]) {
      edges = {
        ...edges,
        [key]: { key, linkTypeId: group.link_type_id, name: group.name, source, target },
      };
      addedEdges += 1;
    }
  }
  if (addedNodes === 0 && addedEdges === 0) return { graph, addedNodes: 0, addedEdges: 0 };
  return { graph: { nodes, edges }, addedNodes, addedEdges };
}

/** Remove nodes and every edge that touches one of them. */
export function removeNodes(graph: GraphSnapshot, keys: Iterable<string>): GraphSnapshot {
  const drop = new Set(keys);
  const nodes: Record<string, GraphNodeRecord> = {};
  for (const [key, node] of Object.entries(graph.nodes)) {
    if (!drop.has(key)) nodes[key] = node;
  }
  const edges: Record<string, GraphEdgeRecord> = {};
  for (const [key, edge] of Object.entries(graph.edges)) {
    if (!drop.has(edge.source) && !drop.has(edge.target)) edges[key] = edge;
  }
  return { nodes, edges };
}

/** Node count per object type, biggest first — the Layers legend. */
export function countNodesByType(graph: GraphSnapshot): { typeId: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const node of Object.values(graph.nodes)) {
    counts.set(node.typeId, (counts.get(node.typeId) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([typeId, count]) => ({ typeId, count }))
    .sort((a, b) => b.count - a.count);
}

/** Edge count per link type — the Layers legend. */
export function countEdgesByType(
  graph: GraphSnapshot
): { linkTypeId: string; name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const edge of Object.values(graph.edges)) {
    const entry = counts.get(edge.linkTypeId) ?? { name: edge.name, count: 0 };
    entry.count += 1;
    counts.set(edge.linkTypeId, entry);
  }
  return [...counts.entries()]
    .map(([linkTypeId, { name, count }]) => ({ linkTypeId, name, count }))
    .sort((a, b) => b.count - a.count);
}

/** The group identity used to remember how many of its neighbours were already added. */
export function linkGroupKey(group: ObjectLinkGroup): string {
  return `${group.link_type_id}|${group.direction}|${group.target_type_id}`;
}

/** The bend of the first parallel link; each further one bends that much more. */
export const LINK_CURVATURE = 0.15;

/**
 * Curvature of the `index`-th of `parallelCount` links between the same two objects (in either direction).
 *
 * A single link is straight: a curve there says nothing. Links between the same pair fan out on alternating sides —
 * and because a link pointing the other way bends to the other side by itself, its curvature is flipped so the
 * fan still puts the two on opposite sides.
 */
export function linkCurvature(index: number, parallelCount: number, reversed = false): number {
  if (parallelCount <= 1) return 0;
  const step = Math.floor(index / 2) + 1;
  const side = (index % 2 === 0 ? -1 : 1) * step;
  return (reversed ? -side : side) * LINK_CURVATURE;
}
