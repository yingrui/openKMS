import { config } from '../config';
import { ontologyFetch, type OntologyExecutionResult } from './ontologyFetch';

export interface OntologyActionTypeResponse {
  id: string;
  api_name: string;
  display_name: string;
  description?: string | null;
  object_type_id: string;
  rule_type: string;
  function_id?: string | null;
  function_version?: number | null;
  parameters?: Record<string, unknown> | unknown[] | null;
  /** Where a successful run is announced (external service + path), or null. */
  webhook_service_id?: string | null;
  webhook_service_name?: string | null;
  webhook_path?: string | null;
  /** `envelope` = metadata payload; `object` = the resource representation a REST API accepts. */
  webhook_body?: 'envelope' | 'object';
  /** The receiver's verb (a removal is DELETE). */
  webhook_method?: string;
  /** External services the bound Function calls — where a Function-rule Action actually goes. */
  function_external_services?: string[];
  /** Newest delivery attempt for its webhook (null when it has none or never ran). */
  last_webhook?: {
    ok: boolean;
    status?: number | null;
    error?: string | null;
    at: string;
  } | null;
  status: string;
  created_at: string;
  updated_at: string;
  /** Computed JSON Schema for Action input (built-in or Function). */
  input_schema?: Record<string, unknown> | null;
}

export interface OntologyActionLogResponse {
  id: string;
  action_type_id: string;
  object_id?: string | null;
  /** What the object was called when the Action ran (display/key property). */
  object_label?: string | null;
  caller_user_id?: string | null;
  status: string;
  input_payload?: Record<string, unknown> | null;
  output_payload?: Record<string, unknown> | null;
  error_message?: string | null;
  /** Webhook delivery outcome — null when the Action registers none. */
  webhook_ok?: boolean | null;
  webhook_status?: number | null;
  webhook_error?: string | null;
  created_at: string;
}

const base = `${config.apiUrl}/api/ontology/action-types`;

export async function fetchOntologyActionTypes(params?: {
  object_type_id?: string;
}): Promise<OntologyActionTypeResponse[]> {
  const qs = new URLSearchParams();
  if (params?.object_type_id) qs.set('object_type_id', params.object_type_id);
  const suffix = qs.toString() ? `?${qs}` : '';
  return ontologyFetch<OntologyActionTypeResponse[]>(`${base}${suffix}`, undefined, 'Failed to fetch actions');
}

export async function fetchOntologyActionType(id: string): Promise<OntologyActionTypeResponse> {
  return ontologyFetch<OntologyActionTypeResponse>(`${base}/${id}`, undefined, 'Failed to fetch action');
}

export async function updateOntologyActionType(
  id: string,
  body: {
    display_name?: string;
    description?: string;
    function_id?: string | null;
    function_version?: number | null;
    parameters?: Record<string, unknown> | unknown[] | null;
    status?: string;
    webhook_service_id?: string | null;
    webhook_path?: string | null;
    webhook_body?: 'envelope' | 'object';
    webhook_method?: string;
  },
): Promise<OntologyActionTypeResponse> {
  return ontologyFetch<OntologyActionTypeResponse>(
    `${base}/${id}`,
    { method: 'PATCH', body: JSON.stringify(body) },
    'Failed to update action',
  );
}

export async function executeOntologyAction(
  actionTypeId: string,
  body: { object_id?: string; input?: Record<string, unknown> },
): Promise<OntologyExecutionResult> {
  return ontologyFetch<OntologyExecutionResult>(
    `${base}/${actionTypeId}/execute`,
    { method: 'POST', body: JSON.stringify(body) },
    'Action execution failed',
  );
}

export interface ActionApplicability {
  id: string;
  api_name: string;
  display_name: string;
  description?: string | null;
  /** Conditions an object must satisfy before this action applies to it. */
  submission_criteria: string[];
  /** The form the menu opens — the dialog builds its fields from this. */
  input_schema?: Record<string, unknown> | null;
  parameters?: Record<string, unknown> | unknown[] | null;
  /** Objects in the current set this action applies to. */
  eligible: number;
  /** Of the ticked objects, how many satisfy the criteria. */
  selected_eligible: number;
  /** Applies to each selected object (modify/delete, or a function that names it) rather than running once. */
  per_object: boolean;
  /** The most objects one run may cover; the executor refuses more. */
  batch_limit: number;
  /** Creates one object from a form of plain fields: offered as "new", never as something to do to the selection. */
  creates: boolean;
  /** The property this action edits in place, when it declares one — that cell gets a pen. */
  inline_edit?: { prop: string; param: string } | null;
  /** Picks one member of a set; never a batch, whatever is selected. */
  exclusive?: boolean;
  /** The author allows "run on all N"; without it the action is only offered for a selection. */
  batch?: boolean;
}

/** Ask which actions this set — and this selection — may take, before drawing the menu. */
export async function fetchApplicableActions(body: {
  object_type_id: string;
  conditions: string[];
  object_ids: string[];
}): Promise<ActionApplicability[]> {
  return ontologyFetch<ActionApplicability[]>(
    `${base}/applicable`,
    { method: 'POST', body: JSON.stringify(body) },
    'Failed to check which actions apply',
  );
}

export interface OntologyActionBatchResult {
  succeeded: number;
  failed: number;
  results: { object_id: string; status: string; error?: string | null }[];
}

export async function executeOntologyActionBatch(
  actionTypeId: string,
  body: {
    object_ids: string[];
    /** Run over the exploration's set instead of the selection — explicit, never a default. */
    apply_to_set?: boolean;
    conditions?: string[];
    input?: Record<string, unknown>;
  },
): Promise<OntologyActionBatchResult> {
  return ontologyFetch<OntologyActionBatchResult>(
    `${base}/${actionTypeId}/execute-batch`,
    { method: 'POST', body: JSON.stringify(body) },
    'Action execution failed',
  );
}

export async function fetchOntologyActionLogs(actionTypeId: string): Promise<OntologyActionLogResponse[]> {
  return ontologyFetch<OntologyActionLogResponse[]>(
    `${base}/${actionTypeId}/logs`,
    undefined,
    'Failed to fetch action logs',
  );
}

export async function createOntologyActionType(body: {
  api_name: string;
  display_name: string;
  description?: string;
  object_type_id: string;
  rule_type?: string;
  function_id?: string;
  function_version?: number;
  parameters?: Record<string, unknown> | unknown[];
}): Promise<OntologyActionTypeResponse> {
  return ontologyFetch<OntologyActionTypeResponse>(
    base,
    { method: 'POST', body: JSON.stringify(body) },
    'Failed to create action',
  );
}

export async function deleteOntologyActionType(id: string): Promise<void> {
  await ontologyFetch<void>(`${base}/${id}`, { method: 'DELETE' }, 'Failed to delete action');
}
