/** Relations between given objects: the shortest chain between two, or the links among a set. */
import { request } from './apiClient';

export interface ObjectPathNode {
  id: string;
  type_id?: string | null;
  type_name: string;
  label: string;
}

export interface ObjectPathLink {
  link_type_id?: string | null;
  name: string;
  /** True when the relationship runs from the previous node to the next (the walk is undirected). */
  forward: boolean;
}

export interface ObjectPathResponse {
  found: boolean;
  nodes: ObjectPathNode[];
  links: ObjectPathLink[];
}

/** How two objects are connected: the shortest chain of links between them within `maxHops`. */
export async function fetchObjectPath(
  fromTypeId: string,
  fromObjectId: string,
  toTypeId: string,
  toObjectId: string,
  maxHops = 4
): Promise<ObjectPathResponse> {
  const qs = new URLSearchParams({
    to_type: toTypeId,
    to_object: toObjectId,
    max_hops: String(maxHops),
  });
  return request<ObjectPathResponse>(
    `/api/object-types/${fromTypeId}/objects/${encodeURIComponent(fromObjectId)}/path?${qs.toString()}`
  );
}

export interface ObjectRef {
  type_id: string;
  object_id: string;
}

export interface ObjectLinkBetweenEdge {
  link_type_id: string;
  name: string;
  source: ObjectRef;
  target: ObjectRef;
}

/** Which of the given objects are connected to each other (link types either end is on). */
export async function fetchLinksBetween(objects: ObjectRef[]): Promise<ObjectLinkBetweenEdge[]> {
  const res = await request<{ edges: ObjectLinkBetweenEdge[] }>('/api/object-types/links-between', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ objects }),
  });
  return res.edges;
}

export interface WalkStep {
  link_type_id: string;
  direction: 'out' | 'in';
  filters: string[];
  /** Intersection objects: the step may only land on these (api ids of its target type). */
  object_ids?: string[];
}

export interface WalkNode {
  type_id: string;
  object_id: string;
  label: string;
  data: Record<string, unknown>;
}

export interface WalkResponse {
  counts: number[];
  nodes: WalkNode[];
  edges: ObjectLinkBetweenEdge[];
}

/** Follow a chain of relations from one object; counts per step and the nodes/links of up to 25 complete chains. */
export async function fetchWalk(
  fromTypeId: string,
  fromObjectId: string,
  steps: WalkStep[]
): Promise<WalkResponse> {
  return request<WalkResponse>(
    `/api/object-types/${fromTypeId}/objects/${encodeURIComponent(fromObjectId)}/walk`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps }),
    }
  );
}

export interface SavedSearchAroundStep {
  link_type_id: string;
  direction: 'out' | 'in';
  filters: string[];
  object_ids?: string[];
}

export interface SavedSearchAround {
  id: string;
  name: string;
  object_type_id: string;
  object_type_name?: string | null;
  steps: SavedSearchAroundStep[];
  owner_name?: string | null;
  mine?: boolean;
}

/** Saved Search Arounds whose start type is `objectTypeId` (the panel's picker). */
export async function fetchSearchArounds(objectTypeId: string): Promise<SavedSearchAround[]> {
  return request<SavedSearchAround[]>(
    `/api/search-arounds?object_type_id=${encodeURIComponent(objectTypeId)}`
  );
}

export async function createSearchAround(body: {
  name: string;
  object_type_id: string;
  steps: SavedSearchAroundStep[];
}): Promise<SavedSearchAround> {
  return request<SavedSearchAround>('/api/search-arounds', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function deleteSearchAround(id: string): Promise<void> {
  return request<void>(`/api/search-arounds/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
