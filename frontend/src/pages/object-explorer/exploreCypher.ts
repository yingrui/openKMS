/* The Cypher the checkbox selection writes, and the graph the result describes.
 *
 * Both used to guess: the label came from the display name (wrong for 6 of 28 types — `AllocationLine` matches
 * nothing, `毛利产品` becomes `____`), and the graph inferred edges from the order of node columns. The API returns
 * `neo4j_label` / `neo4j_rel_type` and nodes / relationships with their ids and types, so neither needs to guess.
 */
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';

/** Rows a generated query asks for. The server caps a response at 500 and says when it truncated. */
export const GENERATED_ROW_LIMIT = 100;

/** The Neo4j node label for an object type: the stored one, else a safe derivation from the name. */
export function objectTypeLabel(
  ot: Pick<ObjectTypeResponse, 'name' | 'neo4j_label'>
): string {
  const stored = ot.neo4j_label?.trim();
  if (stored) return stored;
  const s = ot.name.replace(/[^a-zA-Z0-9_]/g, '_');
  return s || 'Node';
}

export function linkTypeRelType(
  lt: Pick<LinkTypeResponse, 'name' | 'neo4j_rel_type'>
): string {
  const stored = lt.neo4j_rel_type?.trim();
  if (stored) return stored;
  const s = lt.name.replace(/[^a-zA-Z0-9_]/g, '_');
  return s || 'relates_to';
}

/**
 * Lay the selected link types out into chains by shared object type.
 *
 * Two links that meet at a type (`allocationLine → AllocationScenario` then `AllocationScenario → Distributor`)
 * become one pattern `(a)-[r0]->(b)-[r1]->(c)`, which is a path. A link that does not meet any chain starts its own.
 */
function groupIntoChains(links: LinkTypeResponse[]): LinkTypeResponse[][] {
  const chains: LinkTypeResponse[][] = [];
  for (const lt of links) {
    const chain = chains.find(
      (c) =>
        c[c.length - 1].target_object_type_id === lt.source_object_type_id ||
        c[0].source_object_type_id === lt.target_object_type_id
    );
    if (!chain) {
      chains.push([lt]);
      continue;
    }
    if (chain[chain.length - 1].target_object_type_id === lt.source_object_type_id) chain.push(lt);
    else chain.unshift(lt);
  }
  return chains;
}

function chainQuery(
  chain: LinkTypeResponse[],
  labelOf: (objectTypeId: string, fallbackName?: string | null) => string
): string {
  const varName = (i: number) => (i < 26 ? String.fromCharCode(97 + i) : `n${i}`);
  let pattern = `(${varName(0)}:${labelOf(
    chain[0].source_object_type_id,
    chain[0].source_object_type_name
  )})`;
  const ret: string[] = [varName(0)];
  chain.forEach((lt, i) => {
    const relVar = chain.length === 1 ? 'r' : `r${i}`;
    pattern += `-[${relVar}:${linkTypeRelType(lt)}]->(${varName(i + 1)}:${labelOf(
      lt.target_object_type_id,
      lt.target_object_type_name
    )})`;
    ret.push(relVar, varName(i + 1));
  });
  return `MATCH ${pattern}\nRETURN ${ret.join(', ')}\nLIMIT ${GENERATED_ROW_LIMIT}`;
}

/**
 * The query the checkbox selection describes.
 *
 * Several link types are never joined with a comma: `MATCH (a)-[r0]->(b), (c)-[r1]->(d)` is a Cartesian product,
 * and a LIMIT on it returns unrelated pairs. Connected links chain into a path; the rest are UNIONed so every row
 * is still one real relationship.
 */
export function buildCypher(
  selectedObjects: ObjectTypeResponse[],
  selectedLinks: LinkTypeResponse[],
  allObjectTypes: ObjectTypeResponse[]
): string {
  if (selectedLinks.length > 0) {
    const byId = new Map(allObjectTypes.map((ot) => [ot.id, ot]));
    const labelOf = (objectTypeId: string, fallbackName?: string | null): string => {
      const ot = byId.get(objectTypeId);
      if (ot) return objectTypeLabel(ot);
      return fallbackName ? objectTypeLabel({ name: fallbackName }) : 'Node';
    };
    const chains = groupIntoChains(selectedLinks);
    if (chains.length === 1) return chainQuery(chains[0], labelOf);
    return selectedLinks.map((lt) => chainQuery([lt], labelOf)).join('\nUNION\n');
  }
  if (selectedObjects.length > 0) {
    return selectedObjects
      .map(
        (ot) =>
          `MATCH (a:${objectTypeLabel(ot)})\nRETURN a\nLIMIT ${GENERATED_ROW_LIMIT}`
      )
      .join('\nUNION\n');
  }
  return '';
}

export type GraphNode = { id: string; name: string; objectTypeId?: string };
export type GraphLink = {
  source: string;
  target: string;
  linkTypeId?: string;
  /** The relationship type as written on the edge — the link type's name, else the raw Neo4j type. */
  label?: string;
};

type Neo4jNodeJson = { _id: string; _labels?: string[]; [key: string]: unknown };
type Neo4jRelJson = {
  _id?: string;
  _type: string;
  _start: string;
  _end: string;
  [key: string]: unknown;
};

function isNodeJson(v: unknown): v is Neo4jNodeJson {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return typeof o._id === 'string' && Array.isArray(o._labels);
}

function isRelJson(v: unknown): v is Neo4jRelJson {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o._type === 'string' &&
    typeof o._start === 'string' &&
    typeof o._end === 'string'
  );
}

/** What a node is called on screen: its display property, else `name`, else a key, else any scalar. */
function nodeDisplayName(
  props: Record<string, unknown>,
  ot: ObjectTypeResponse | undefined,
  fallback: string
): string {
  const value = (key?: string | null): string | null => {
    if (!key) return null;
    const v = props[key];
    return v === null || v === undefined || v === '' ? null : String(v);
  };
  const fromDisplay = value(ot?.display_property);
  if (fromDisplay) return fromDisplay;
  const fromName = value('name');
  if (fromName) return fromName;
  for (const key of ot?.key_properties ?? []) {
    const v = value(key);
    if (v) return v;
  }
  const fromId = value('id');
  if (fromId) return fromId;
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('_')) continue;
    if (v !== null && v !== undefined && v !== '' && typeof v !== 'object') return String(v);
  }
  return fallback;
}

/**
 * Read the graph the rows describe.
 *
 * Nodes and relationships come from the values the API returned (their element id, labels and type), not from
 * column order: `RETURN b, a` draws the same edge as `RETURN a, b`, and a node repeated across rows is one node.
 */
export function resultToGraph(
  result: { columns: string[]; rows: Record<string, unknown>[] },
  objectTypes: ObjectTypeResponse[],
  linkTypes: LinkTypeResponse[],
  nodeFallback: string
): { nodes: GraphNode[]; links: GraphLink[] } {
  const typeByLabel = new Map<string, ObjectTypeResponse>();
  for (const ot of objectTypes) {
    typeByLabel.set(objectTypeLabel(ot), ot);
    if (ot.name) typeByLabel.set(ot.name, ot);
  }
  const linkTypeByRel = new Map<string, LinkTypeResponse>();
  for (const lt of linkTypes) {
    linkTypeByRel.set(linkTypeRelType(lt), lt);
    if (lt.name) linkTypeByRel.set(lt.name, lt);
  }

  const nodes = new Map<string, GraphNode>();
  const links = new Map<string, GraphLink>();

  const addNode = (n: Neo4jNodeJson) => {
    if (nodes.has(n._id)) return;
    const ot = typeByLabel.get(n._labels?.[0] ?? '');
    nodes.set(n._id, {
      id: n._id,
      name: nodeDisplayName(n, ot, nodeFallback),
      ...(ot ? { objectTypeId: ot.id } : {}),
    });
  };

  const addRel = (r: Neo4jRelJson) => {
    const key = r._id ?? `${r._type}:${r._start}->${r._end}`;
    if (links.has(key)) return;
    const lt = linkTypeByRel.get(r._type);
    links.set(key, {
      source: r._start,
      target: r._end,
      ...(lt ? { linkTypeId: lt.id } : {}),
      label: lt?.name ?? r._type,
    });
    // `RETURN r` alone: the endpoint nodes were not returned, but the edge still needs something to point at.
    for (const end of [r._start, r._end]) {
      if (!nodes.has(end)) nodes.set(end, { id: end, name: nodeFallback });
    }
  };

  const collectNodes = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(collectNodes);
      return;
    }
    if (typeof v !== 'object' || v === null) return;
    if (isNodeJson(v)) {
      addNode(v);
      return;
    }
    if (isRelJson(v)) return;
    Object.values(v as Record<string, unknown>).forEach(collectNodes);
  };

  const collectRels = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(collectRels);
      return;
    }
    if (typeof v !== 'object' || v === null) return;
    if (isRelJson(v)) {
      addRel(v);
      return;
    }
    if (isNodeJson(v)) return;
    Object.values(v as Record<string, unknown>).forEach(collectRels);
  };

  for (const row of result.rows) {
    for (const col of result.columns) collectNodes(row[col]);
  }
  for (const row of result.rows) {
    for (const col of result.columns) collectRels(row[col]);
  }

  return { nodes: [...nodes.values()], links: [...links.values()] };
}
