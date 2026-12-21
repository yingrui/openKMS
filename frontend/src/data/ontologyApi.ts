/** API for ontology (object types, link types, instances). */
import { request } from './apiClient';

// --- Object Type ---

export interface PropertyDef {
  name: string;
  type: string;
  required: boolean;
  /** Written by an ontology rule rather than recorded — the reader should be told where the value comes from. */
  derived?: boolean;
}

export interface ObjectTypeResponse {
  id: string;
  name: string;
  /**
   * The name Function code and Cypher use (`client("WorkItem")`, `MATCH (n:WorkItem)`).
   * Fixed at creation; `name` is the label people see and may change. Null on legacy rows.
   */
  api_name?: string | null;
  /** Neo4j node label — fixed at creation, so a rename keeps indexed nodes addressable. */
  neo4j_label?: string | null;
  description?: string | null;
  dataset_id?: string | null;
  dataset_name?: string | null;
  /** The properties that identify an object (1..n); the API id is their encoded join. */
  key_properties?: string[];
  is_master_data?: boolean;
  display_property?: string | null;
  /** Extra properties the keyword search looks in; display and key are always searched. */
  search_properties?: string[];
  /** Curated out of the explorer's lists; still readable and linkable. */
  is_hidden?: boolean;
  properties: PropertyDef[];
  instance_count: number;
  /** When the graph mirror was last written; null means never indexed. */
  last_indexed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ObjectTypeListResponse {
  items: ObjectTypeResponse[];
  total: number;
}

export async function fetchObjectTypes(params?: {
  countFromNeo4j?: boolean;
  isMasterData?: boolean;
  /** Include types curated out of the explorer. The ontology manager needs them; the explorer does not. */
  includeHidden?: boolean;
}): Promise<ObjectTypeListResponse> {
  return request<ObjectTypeListResponse>('/api/object-types', {
    query: {
      count_from_neo4j: params?.countFromNeo4j ? true : undefined,
      is_master_data: params?.isMasterData,
      include_hidden: params?.includeHidden ? true : undefined,
    },
  });
}

export interface ObjectTypeFamily {
  id: string;
  parents: { id: string; name: string }[];
  children: { id: string; name: string }[];
  /** Every type under this one — what "this type" means to a list, a rule, or a prompt. */
  descendant_ids: string[];
  /** Neo4j labels a query must match to cover the family, this type's own first. */
  labels: string[];
}

export async function fetchObjectTypeFamily(objectTypeId: string): Promise<ObjectTypeFamily> {
  return request<ObjectTypeFamily>(`/api/object-types/${objectTypeId}/family`);
}

/** Replace this type's parents. The server refuses cycles, self-parents and hierarchies deeper than 5. */
export async function setObjectTypeParents(
  objectTypeId: string,
  parents: string[],
): Promise<{ parents: { id: string; name: string }[]; labels: string[] }> {
  return request(`/api/object-types/${objectTypeId}/parents`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ parents }),
  });
}

export async function fetchObjectType(
  objectTypeId: string,
  params?: { countFromNeo4j?: boolean }
): Promise<ObjectTypeResponse> {
  return request<ObjectTypeResponse>(`/api/object-types/${objectTypeId}`, {
    query: { count_from_neo4j: params?.countFromNeo4j ? true : undefined },
  });
}

export async function createObjectType(data: {
  name: string;
  /** Generated from `name` when it has ASCII parts; required for names that do not. */
  api_name?: string;
  description?: string;
  dataset_id?: string;
  key_properties?: string[];
  is_master_data?: boolean;
  display_property?: string;
  properties?: PropertyDef[];
}): Promise<ObjectTypeResponse> {
  return request<ObjectTypeResponse>('/api/object-types', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function updateObjectType(
  objectTypeId: string,
  data: { name?: string; api_name?: string; description?: string; dataset_id?: string; key_properties?: string[]; is_master_data?: boolean; display_property?: string; search_properties?: string[]; is_hidden?: boolean; properties?: PropertyDef[] }
): Promise<ObjectTypeResponse> {
  return request<ObjectTypeResponse>(`/api/object-types/${objectTypeId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function indexObjectTypesToNeo4j(neo4jDataSourceId: string): Promise<{
  object_types_indexed: number;
  nodes_created: number;
}> {
  return request<{ object_types_indexed: number; nodes_created: number }>('/api/object-types/index-to-neo4j', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ neo4j_data_source_id: neo4jDataSourceId }),
  });
}

export async function indexObjectTypeToNeo4j(
  objectTypeId: string,
  neo4jDataSourceId: string
): Promise<{ object_types_indexed: number; nodes_created: number }> {
  return request<{ object_types_indexed: number; nodes_created: number }>(
    `/api/object-types/${encodeURIComponent(objectTypeId)}/index-to-neo4j`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ neo4j_data_source_id: neo4jDataSourceId }),
    }
  );
}

export const PURGE_TYPE_CONFIRM_PREFIX = 'PURGE ';

export interface PurgeOntologyDataResponse {
  object_instances_deleted: number;
  link_instances_deleted: number;
  neo4j_nodes_deleted: number;
  neo4j_relationships_deleted: number;
  object_types_cleared: number;
  link_types_cleared: number;
}

/** Wipe queue + Neo4j nodes for one object type. confirm must be `PURGE {typeName}`. */
export async function purgeObjectTypeInstances(
  objectTypeId: string,
  data: { confirm: string; neo4j_data_source_id?: string },
): Promise<PurgeOntologyDataResponse> {
  return request<PurgeOntologyDataResponse>(
    `/api/object-types/${encodeURIComponent(objectTypeId)}/purge-instances`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    },
  );
}

export async function generateCypherFromQuestion(question: string): Promise<{ cypher: string; explanation: string }> {
  return request<{ cypher: string; explanation: string }>('/api/ontology/text-to-cypher', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });
}

export async function summarizeAnswer(payload: {
  question: string;
  cypher: string;
  columns: string[];
  rows: Record<string, unknown>[];
}): Promise<{ answer: string }> {
  return request<{ answer: string }>('/api/ontology/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export interface CypherQueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  /** More records existed than the server returns per query (500); the rows are a prefix, not the whole set. */
  truncated?: boolean;
}

export async function executeCypherQuery(cypher: string): Promise<CypherQueryResult> {
  return request<CypherQueryResult>('/api/ontology/explore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cypher }),
  });
}

export async function indexLinkTypesToNeo4j(neo4jDataSourceId: string): Promise<{
  link_types_indexed: number;
  relationships_created: number;
}> {
  return request<{ link_types_indexed: number; relationships_created: number }>('/api/link-types/index-to-neo4j', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ neo4j_data_source_id: neo4jDataSourceId }),
  });
}

export async function indexLinkTypeToNeo4j(
  linkTypeId: string,
  neo4jDataSourceId: string
): Promise<{ link_types_indexed: number; relationships_created: number }> {
  return request<{ link_types_indexed: number; relationships_created: number }>(
    `/api/link-types/${encodeURIComponent(linkTypeId)}/index-to-neo4j`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ neo4j_data_source_id: neo4jDataSourceId }),
    }
  );
}

export async function deleteObjectType(objectTypeId: string): Promise<void> {
  return request<void>(`/api/object-types/${objectTypeId}`, { method: 'DELETE' });
}

// --- Object Instance ---

export interface ObjectInstanceResponse {
  id: string;
  object_type_id: string;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** One object on the other side of a link, as an Object View lists it. */
export interface LinkedObject {
  id: string;
  label: string;
  data: Record<string, unknown>;
}

export interface ObjectLinkGroup {
  link_type_id: string;
  api_name: string;
  name: string;
  direction: 'out' | 'in';
  target_type_id: string;
  target_type_name: string;
  objects: LinkedObject[];
  /** Total neighbours in this group (not just this page). */
  count?: number;
  has_more: boolean;
}

export interface ObjectLinksResponse {
  items: ObjectLinkGroup[];
}

export interface ObjectSearchHit {
  id: string;
  label: string;
  /** The field the query hit, so the sample can say why it is here. */
  matched?: string | null;
}

export interface ObjectSearchTypeResult {
  object_type_id: string;
  name: string;
  api_name?: string | null;
  /** Matches of this type, capped — past the cap the number means "at least this many". */
  total: number;
  /** True when `total` is the ceiling rather than the count. */
  capped: boolean;
  sample: ObjectSearchHit[];
}

/** One query over the whole ontology: which types matched, how many, and a few objects of each. */
export async function searchObjects(body: {
  q: string;
  typeIds?: string[];
  perType?: number;
}): Promise<ObjectSearchTypeResult[]> {
  const response = await request<{ items: ObjectSearchTypeResult[] }>(
    '/api/object-types/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        q: body.q,
        type_ids: body.typeIds ?? [],
        per_type: body.perType,
      }),
    }
  );
  return response.items;
}

export interface ObjectActionLogEntry {
  id: string;
  action_type_id: string;
  action_name: string;
  status: string;
  caller_user_id?: string | null;
  error?: string | null;
  created_at: string;
}

/** What happened to this object: the Actions run against it, newest first. */
export async function fetchObjectActionLogs(
  objectTypeId: string,
  objectId: string,
  limit = 5
): Promise<ObjectActionLogEntry[]> {
  const response = await request<{ items: ObjectActionLogEntry[] }>(
    `/api/object-types/${objectTypeId}/objects/${encodeURIComponent(objectId)}/action-logs?limit=${limit}`
  );
  return response.items;
}

export interface UndeclaredProperties {
  declared: string[];
  in_graph: string[];
  /** In the graph, not declared — a chart cannot use them. */
  missing: string[];
}

export async function fetchUndeclaredProperties(
  objectTypeId: string
): Promise<UndeclaredProperties> {
  return request<UndeclaredProperties>(
    `/api/object-types/${objectTypeId}/properties/from-graph`
  );
}

/** Append the properties the graph holds to this type's declarations. Never removes. */
export async function declarePropertiesFromGraph(
  objectTypeId: string
): Promise<ObjectTypeResponse> {
  return request<ObjectTypeResponse>(
    `/api/object-types/${objectTypeId}/properties/from-graph`,
    { method: 'POST' }
  );
}

export async function fetchObject(
  objectTypeId: string,
  objectId: string
): Promise<ObjectInstanceResponse> {
  return request<ObjectInstanceResponse>(
    `/api/object-types/${objectTypeId}/objects/${encodeURIComponent(objectId)}`
  );
}

export async function fetchObjectLinks(
  objectTypeId: string,
  objectId: string,
  params?: { perLink?: number; offset?: number; filters?: string[] }
): Promise<ObjectLinksResponse> {
  const qs = new URLSearchParams();
  if (params?.perLink) qs.set('per_link', String(params.perLink));
  if (params?.offset) qs.set('offset', String(params.offset));
  for (const filter of params?.filters ?? []) {
    if (filter.trim()) qs.append('f', filter);
  }
  const suffix = qs.toString();
  return request<ObjectLinksResponse>(
    `/api/object-types/${objectTypeId}/objects/${encodeURIComponent(objectId)}/links${suffix ? `?${suffix}` : ''}`
  );
}

export interface ObjectInstanceListResponse {
  items: ObjectInstanceResponse[];
  total: number;
  /**
   * `false` when the type has objects to index but the graph shows none (never indexed), `null`
   * when no verdict was made. Objects are read from the graph only.
   */
  indexed?: boolean | null;
}

export async function fetchObjectInstances(
  objectTypeId: string,
  params?: {
    search?: string;
    limit?: number;
    offset?: number;
    /** `<prop>:<op>:<value>` or `@<link>/<prop>:<op>:<value>` — the object set's conditions. */
    filters?: string[];
    /** `-prop,other` */
    sort?: string;
    /** Legacy equality filters; sent as `prop.<name>=<value>` and equivalent to `eq`. */
    propFilters?: Record<string, string>;
  }
): Promise<ObjectInstanceListResponse> {
  const usp = new URLSearchParams();
  if (params?.search) usp.set('search', params.search);
  for (const filter of params?.filters ?? []) {
    if (filter.trim()) usp.append('f', filter);
  }
  if (params?.sort) usp.set('sort', params.sort);
  if (params?.limit !== undefined) usp.set('limit', String(params.limit));
  if (params?.offset !== undefined) usp.set('offset', String(params.offset));
  for (const [k, v] of Object.entries(params?.propFilters || {})) {
    usp.set(`prop.${k}`, v);
  }
  const qs = usp.toString();
  return request<ObjectInstanceListResponse>(
    `/api/object-types/${objectTypeId}/objects${qs ? `?${qs}` : ''}`
  );
}

/** How a value list is ordered: by how many objects hold a value, or by the value itself. */
export type ChartOrder = 'count-desc' | 'count-asc' | 'value-asc' | 'value-desc';

export interface ObjectAggregateChart {
  /** `prop` is the queried type's property, or `@link/property` when it reads a neighbour. */
  prop: string;
  /** A value distribution: the property as text, how many objects hold it, and the metric when one was asked for. */
  values?: {
    value: string;
    count: number;
    measure?: number;
    baseline?: number;
    baseline_measure?: number;
  }[];
  /** A cross-tab: one cell per (value, split) pair. */
  split?: string;
  cells?: {
    value: string;
    split: string;
    count: number;
    measure?: number | null;
    baseline?: number;
  }[];
  /** `chronological`: the values are periods, in their own order — draw a trend, not a ranking. */
  order?: 'chronological' | ChartOrder;
  /** Present when a second set was compared: the same value in that set. */
  baseline?: number;
  baseline_measure?: number;
  /** A numeric property arrives as intervals instead — the server decides, from the data. */
  buckets?: { from: number; to: number; count: number }[];
  min?: number;
  max?: number;
  /** Objects with a number, and objects in the set — a histogram that hides the difference reads as the smaller one. */
  counted?: number;
  /** Objects behind the chart (a histogram's set, or the set of a value list that was cut). */
  total?: number;
  /** `metric=unique`: how many distinct values the property has over this set. */
  unique?: number;
  truncated?: boolean;
}

/**
 * Property distributions over the **current object set** — one entry per requested prop.
 * Charts are how the exploration is driven, so they take the same `filters`/`search` the table does.
 */
export async function fetchObjectAggregate(
  objectTypeId: string,
  params: {
    props: string[];
    search?: string;
    filters?: string[];
    limit?: number;
    /** Ask for intervals; a text property still comes back as values. */
    buckets?: number;
    metric?: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'p50' | 'p90' | 'linked' | 'unique';
    measure?: string;
    split?: string;
    /** A listogram's sort: how many objects hold a value, or the value itself, each way round. */
    order?: ChartOrder;
    /** A keyword on the charted property, so a chart can be read among 200 values. */
    valueQuery?: string;
    /** A second set to aggregate the same chart over: what the numbers are compared against. */
    compare?: { filters: string[]; search?: string };
  }
): Promise<{ charts: ObjectAggregateChart[] }> {
  const usp = new URLSearchParams();
  for (const prop of params.props) usp.append('prop', prop);
  if (params.buckets) usp.set('buckets', String(params.buckets));
  if (params.metric && params.metric !== 'count') usp.set('metric', params.metric);
  if (params.measure) usp.set('measure', params.measure);
  if (params.split) usp.set('split', params.split);
  if (params.order && params.order !== 'count-desc') usp.set('order', params.order);
  if (params.valueQuery?.trim()) usp.set('value_q', params.valueQuery.trim());
  if (params.compare) {
    let conditions = 0;
    for (const filter of params.compare.filters) {
      if (filter.trim()) {
        usp.append('compare_f', filter);
        conditions += 1;
      }
    }
    if (params.compare.search) usp.set('compare_search', params.compare.search);
    /* "Every object" is a set with no conditions of its own. Without this the request carries no comparison at all
       and the charts quietly draw a single series — the reader picked a baseline and saw nothing happen. */
    if (conditions === 0) usp.set('compare_all', '1');
  }
  if (params.search) usp.set('search', params.search);
  for (const filter of params.filters ?? []) {
    if (filter.trim()) usp.append('f', filter);
  }
  if (params.limit !== undefined) usp.set('limit', String(params.limit));
  return request<{ charts: ObjectAggregateChart[] }>(
    `/api/object-types/${objectTypeId}/aggregate?${usp.toString()}`
  );
}

export async function createObjectInstance(
  objectTypeId: string,
  data: Record<string, unknown>
): Promise<ObjectInstanceResponse> {
  return request<ObjectInstanceResponse>(`/api/object-types/${objectTypeId}/objects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
}

export async function updateObjectInstance(
  objectTypeId: string,
  objectId: string,
  data: Record<string, unknown>
): Promise<ObjectInstanceResponse> {
  return request<ObjectInstanceResponse>(`/api/object-types/${objectTypeId}/objects/${objectId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
}

export async function deleteObjectInstance(
  objectTypeId: string,
  objectId: string
): Promise<void> {
  return request<void>(`/api/object-types/${objectTypeId}/objects/${objectId}`, { method: 'DELETE' });
}

// --- Link Type ---

export const CARDINALITY_OPTIONS = ['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'] as const;

export type Cardinality = (typeof CARDINALITY_OPTIONS)[number];

export interface LinkTypeResponse {
  id: string;
  name: string;
  /** Frozen identifier for Function code and Cypher; `name` is the display label. */
  api_name?: string | null;
  /** Neo4j relationship type — fixed at creation, so a rename keeps indexed edges addressable. */
  neo4j_rel_type?: string | null;
  description?: string | null;
  source_object_type_id: string;
  target_object_type_id: string;
  source_object_type_name?: string | null;
  target_object_type_name?: string | null;
  cardinality: string;
  /** The relation composes with itself: `A supplies B supplies C` means `A supplies C`. */
  is_transitive?: boolean;
  dataset_id?: string | null;
  dataset_name?: string | null;
  source_key_property?: string | null;
  target_key_property?: string | null;
  source_dataset_column?: string | null;
  target_dataset_column?: string | null;
  link_count: number;
  created_at: string;
  updated_at: string;
}

export interface LinkTypeListResponse {
  items: LinkTypeResponse[];
  total: number;
}

export async function fetchLinkTypes(params?: { countFromNeo4j?: boolean }): Promise<LinkTypeListResponse> {
  return request<LinkTypeListResponse>('/api/link-types', {
    query: { count_from_neo4j: params?.countFromNeo4j ? true : undefined },
  });
}

export async function fetchLinkType(
  linkTypeId: string,
  params?: { countFromNeo4j?: boolean }
): Promise<LinkTypeResponse> {
  return request<LinkTypeResponse>(`/api/link-types/${linkTypeId}`, {
    query: { count_from_neo4j: params?.countFromNeo4j ? true : undefined },
  });
}

export async function createLinkType(data: {
  name: string;
  /** Generated from `name` when it has ASCII parts; required for names that do not. */
  api_name?: string;
  description?: string;
  source_object_type_id: string;
  target_object_type_id: string;
  cardinality?: string;
  is_transitive?: boolean;
  dataset_id?: string;
  source_key_property?: string;
  target_key_property?: string;
  source_dataset_column?: string;
  target_dataset_column?: string;
}): Promise<LinkTypeResponse> {
  return request<LinkTypeResponse>('/api/link-types', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function updateLinkType(
  linkTypeId: string,
  data: {
    name?: string;
    api_name?: string;
    description?: string;
    source_object_type_id?: string;
    target_object_type_id?: string;
    cardinality?: string;
    is_transitive?: boolean;
    dataset_id?: string;
    source_key_property?: string;
    target_key_property?: string;
    source_dataset_column?: string;
    target_dataset_column?: string;
  }
): Promise<LinkTypeResponse> {
  return request<LinkTypeResponse>(`/api/link-types/${linkTypeId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function deleteLinkType(linkTypeId: string): Promise<void> {
  return request<void>(`/api/link-types/${linkTypeId}`, { method: 'DELETE' });
}

// --- Link Instance ---

export interface LinkInstanceResponse {
  id: string;
  link_type_id: string;
  source_object_id: string;
  target_object_id: string;
  source_key_value?: string | null;  // FK value when from dataset junction table
  target_key_value?: string | null;  // FK value when from dataset junction table
  source_data?: Record<string, unknown> | null;
  target_data?: Record<string, unknown> | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface LinkInstanceListResponse {
  items: LinkInstanceResponse[];
  total: number;
  /**
   * `false` when the link type has source objects to index but the graph shows no edges, `null`
   * when no verdict was made. Links are read from the graph only.
   */
  indexed?: boolean | null;
}

export async function fetchLinkInstances(linkTypeId: string): Promise<LinkInstanceListResponse> {
  return request<LinkInstanceListResponse>(`/api/link-types/${linkTypeId}/links`);
}

export async function createLinkInstance(
  linkTypeId: string,
  data: { source_object_id: string; target_object_id: string }
): Promise<LinkInstanceResponse> {
  return request<LinkInstanceResponse>(`/api/link-types/${linkTypeId}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function deleteLinkInstance(linkTypeId: string, linkId: string): Promise<void> {
  return request<void>(`/api/link-types/${linkTypeId}/links/${linkId}`, { method: 'DELETE' });
}
