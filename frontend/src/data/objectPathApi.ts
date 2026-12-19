/** How two objects are connected — the shortest chain of links between them. */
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
