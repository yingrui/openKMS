/**
 * Ontology rules — a business judgement over a type, stored as data.
 *
 * The condition is passed through as the JSON the server compiles; this file does not model its parts,
 * because a second shape here would drift from the one the evaluator runs.
 */

const API_BASE = '/api';

export type RuleProduct = 'derive_property' | 'filter' | 'violation' | 'flag';
export type RuleStatus = 'active' | 'retired';

export type ConditionKind = 'field' | 'exists' | 'aggregate' | 'path' | 'traverse';

export type ConditionClause = {
  kind: ConditionKind;
  field?: string;
  link?: string;
  /** For `path`: the chain, in order (1–4 links). The server refuses a chain that does not connect. */
  links?: string[];
  /** For `traverse`: how many hops of the one composable relation to walk (1–3). */
  maxHops?: number;
  agg?: 'count' | 'sum';
  op?: string;
  value?: string | number;
  where?: { field: string; op: string; value: string | number };
};

export type RuleCondition = {
  match: 'all' | 'any';
  conditions: ConditionClause[];
};

export type OntologyRule = {
  id: string;
  name: string;
  description: string;
  scope_type_id: string;
  scope_type_name?: string | null;
  condition: RuleCondition | null;
  product: RuleProduct;
  target_property: string | null;
  /** A derive rule's outcomes, in priority order (first match wins). A filter rule has none. */
  outcomes: { when: RuleCondition; value: string }[] | null;
  owner: string | null;
  version: number;
  status: RuleStatus;
  effective_from: string | null;
  last_run_at: string | null;
  hit_count: number | null;
  created_at: string;
  updated_at: string;
};

export type RuleHit = { object_id: string; label: string; from_ids: string[] };

export type EvaluateReport = {
  matched: number;
  written: number;
  cleared: number;
  hits: RuleHit[];
  skipped: boolean;
};

export type PreviewChange = {
  entering: string[];
  leaving: string[];
  matched_now: number;
  matched_after: number;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      // keep the status line
    }
    throw new Error(detail);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export function fetchOntologyRules(params: {
  scopeTypeId?: string;
  owner?: string;
  status?: string;
  q?: string;
} = {}): Promise<{ items: OntologyRule[]; total: number }> {
  const search = new URLSearchParams();
  if (params.scopeTypeId) search.set('scope_type_id', params.scopeTypeId);
  if (params.owner) search.set('owner', params.owner);
  if (params.status) search.set('status', params.status);
  if (params.q) search.set('q', params.q);
  const query = search.toString();
  return request(`/ontology-rules${query ? `?${query}` : ''}`);
}

export function fetchOntologyRule(id: string): Promise<OntologyRule> {
  return request(`/ontology-rules/${id}`);
}

export type RuleInput = {
  name: string;
  description: string;
  scope_type_id: string;
  /** A filter rule's condition; omit for a derive rule. */
  condition?: RuleCondition | null;
  product: RuleProduct;
  target_property?: string | null;
  outcomes?: { when: RuleCondition; value: string }[] | null;
  owner?: string | null;
  effective_from?: string | null;
};

export function createOntologyRule(body: RuleInput): Promise<OntologyRule> {
  return request('/ontology-rules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function updateOntologyRule(id: string, body: Partial<RuleInput>): Promise<OntologyRule> {
  return request(`/ontology-rules/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type RuleMatchEvidence = { id: string; via: string; label: string };

export type RuleMatchObject = {
  id: string;
  display: string;
  label: string;
  /** The outcome that selected this object. */
  value: string;
  /** The properties the condition compared, with the value that satisfied it. */
  fields: { name: string; value: string | null }[];
  /** The objects each match rests on, and the relation that connects them. */
  from: RuleMatchEvidence[];
};

export type RuleMatch = {
  type: { id: string; name: string; label: string };
  property: string | null;
  outcomes: { value: string }[];
  objects: RuleMatchObject[];
};

/** What the rule selects right now — read-only, for the graph and the list. */
export function fetchRuleMatches(id: string, limit = 200): Promise<RuleMatch> {
  return request(`/ontology-rules/${id}/matches?limit=${limit}`);
}

export function evaluateOntologyRule(id: string): Promise<EvaluateReport> {
  return request(`/ontology-rules/${id}/evaluate`, { method: 'POST' });
}

export function previewOntologyRule(id: string, condition: RuleCondition): Promise<PreviewChange> {
  return request(`/ontology-rules/${id}/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ condition }),
  });
}

export function retireOntologyRule(id: string): Promise<OntologyRule> {
  return request(`/ontology-rules/${id}/retire`, { method: 'POST' });
}

export function deleteOntologyRule(id: string): Promise<{ deleted: boolean }> {
  return request(`/ontology-rules/${id}`, { method: 'DELETE' });
}
