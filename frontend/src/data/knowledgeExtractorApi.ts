/** API for the Knowledge Extractor app. */
import { request } from './apiClient';

export type ExtractorSourceKind = 'document_channel' | 'article_channel';
export type CandidateKind = 'object' | 'link' | 'action';

export interface ExtractorRunSummary {
  id: string;
  profile_id: string | null;
  profile_name: string;
  profile_version: number;
  model_id: string | null;
  model_name: string | null;
  status: string;
  counts: Record<string, number> | null;
  usage: Record<string, number> | null;
  error: string | null;
  created_by_name: string | null;
  created_via?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  applied_at?: string | null;
  applied_by?: string | null;
  reverted_at?: string | null;
  reverted_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractorRunItem {
  id: string;
  run_id: string;
  source_kind: string;
  source_id: string;
  title: string | null;
  content_sha256: string | null;
  status: string;
  error: string | null;
  counts: Record<string, number> | null;
  usage: Record<string, number> | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface ExtractorRun extends ExtractorRunSummary {
  mapping_snapshot: Record<string, unknown>;
  scope: Record<string, unknown>;
  items: ExtractorRunItem[];
}

export interface ExtractorProfile {
  id: string;
  name: string;
  description: string | null;
  source_kind: ExtractorSourceKind;
  source_channel_id: string;
  model_id: string | null;
  mapping: Record<string, unknown>;
  version: number;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  pending_count: number;
  issue_count: number;
  latest_run: ExtractorRunSummary | null;
}

export interface ExtractorCheck {
  rule: string;
  ok: boolean;
  message?: string;
}

export interface ExtractorCandidate {
  id: string;
  run_id: string;
  run_item_id: string | null;
  kind: CandidateKind;
  type_id: string;
  data: Record<string, unknown> | null;
  key_value: string | null;
  resolved_object_id: string | null;
  link_source_ref: Record<string, unknown> | null;
  link_target_ref: Record<string, unknown> | null;
  action_target: Record<string, unknown> | null;
  possible_matches?: { id: string; label: string }[] | null;
  before_values: Record<string, unknown> | null;
  evidence: { quote?: string; start?: number | null; end?: number | null } | null;
  checks: ExtractorCheck[];
  source: string;
  status: string;
  decision: Record<string, unknown> | null;
  history: Record<string, unknown>[];
  apply_error: string | null;
  applied_at: string | null;
  result_object_id: string | null;
  action_log_id: string | null;
  revert_note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExtractorSource {
  id: string;
  run_id: string;
  candidate_id: string;
  target_kind: string;
  target_type_id: string;
  target_id: string;
  source_kind: string;
  source_id: string;
  quote: string | null;
  created_at: string;
}

export interface ExtractorProfileCreate {
  name: string;
  description?: string | null;
  source_kind: ExtractorSourceKind;
  source_channel_id: string;
  model_id?: string | null;
  mapping: Record<string, unknown>;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export function fetchExtractorProfiles(): Promise<ExtractorProfile[]> {
  return request<ExtractorProfile[]>('/api/knowledge-extractor/profiles');
}

export function fetchExtractorProfile(id: string): Promise<ExtractorProfile> {
  return request<ExtractorProfile>(`/api/knowledge-extractor/profiles/${id}`);
}

export function createExtractorProfile(body: ExtractorProfileCreate): Promise<ExtractorProfile> {
  return request<ExtractorProfile>('/api/knowledge-extractor/profiles', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function updateExtractorProfile(
  id: string,
  body: Partial<ExtractorProfileCreate>,
): Promise<ExtractorProfile> {
  return request<ExtractorProfile>(`/api/knowledge-extractor/profiles/${id}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function deleteExtractorProfile(id: string): Promise<void> {
  return request<void>(`/api/knowledge-extractor/profiles/${id}`, { method: 'DELETE' });
}

export function fetchExtractorRuns(profileId: string): Promise<ExtractorRunSummary[]> {
  return request<ExtractorRunSummary[]>(`/api/knowledge-extractor/profiles/${profileId}/runs`);
}

export function createExtractorRun(
  profileId: string,
  body: { mode: 'all' | 'selected'; source_ids?: string[] },
): Promise<ExtractorRun> {
  return request<ExtractorRun>(`/api/knowledge-extractor/profiles/${profileId}/runs`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function fetchExtractorRun(runId: string): Promise<ExtractorRun> {
  return request<ExtractorRun>(`/api/knowledge-extractor/runs/${runId}`);
}

export function fetchExtractorCandidates(
  runId: string,
  params?: {
    status?: string;
    kind?: string;
    has_issue?: boolean;
    source?: string;
    limit?: number;
    offset?: number;
  },
): Promise<{ items: ExtractorCandidate[]; total: number }> {
  return request<{ items: ExtractorCandidate[]; total: number }>(
    `/api/knowledge-extractor/runs/${runId}/candidates`,
    {
      query: {
        status: params?.status,
        kind: params?.kind,
        has_issue: params?.has_issue,
        source: params?.source,
        limit: params?.limit ?? 200,
        offset: params?.offset ?? 0,
      },
    },
  );
}

export interface ExtractorManualCandidateCreate {
  kind: CandidateKind;
  type_id: string;
  run_item_id?: string | null;
  data?: Record<string, unknown> | null;
  link_source_ref?: Record<string, unknown> | null;
  link_target_ref?: Record<string, unknown> | null;
  action_target?: Record<string, unknown> | null;
  quote?: string | null;
}

export function createManualExtractorCandidate(
  runId: string,
  body: ExtractorManualCandidateCreate,
): Promise<ExtractorCandidate> {
  return request<ExtractorCandidate>(`/api/knowledge-extractor/runs/${runId}/candidates`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function fetchExtractorCandidate(id: string): Promise<ExtractorCandidate> {
  return request<ExtractorCandidate>(`/api/knowledge-extractor/candidates/${id}`);
}

export function reviseExtractorCandidate(
  id: string,
  body: {
    data?: Record<string, unknown>;
    link_source_ref?: Record<string, unknown>;
    link_target_ref?: Record<string, unknown>;
    action_target?: Record<string, unknown>;
    reason?: string;
  },
): Promise<ExtractorCandidate> {
  return request<ExtractorCandidate>(`/api/knowledge-extractor/candidates/${id}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function decideExtractorCandidate(
  id: string,
  body: {
    action: 'accept' | 'reject';
    reason?: string;
    scope?: 'this' | 'rule';
    override?: boolean;
    override_reason?: string;
  },
): Promise<ExtractorCandidate> {
  return request<ExtractorCandidate>(`/api/knowledge-extractor/candidates/${id}/decision`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });
}

export function applyExtractorRun(runId: string): Promise<{
  status: string;
  applied: string[];
  failed: { candidate_id: string; error: string }[];
  skipped: string[];
}> {
  return request(`/api/knowledge-extractor/runs/${runId}/apply`, { method: 'POST' });
}

export function revertExtractorRun(runId: string): Promise<{
  status: string;
  reverted: string[];
  skipped: { candidate_id: string; reason: string }[];
  not_revertible: { candidate_id: string; reason: string }[];
}> {
  return request(`/api/knowledge-extractor/runs/${runId}/revert`, { method: 'POST' });
}

export function fetchExtractorSources(
  targetKind: 'object' | 'link',
  targetTypeId: string,
  targetId: string,
): Promise<ExtractorSource[]> {
  return request<ExtractorSource[]>('/api/knowledge-extractor/sources', {
    query: { target_kind: targetKind, target_type_id: targetTypeId, target_id: targetId },
  });
}
