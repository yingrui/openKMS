/** Domain Services a Function may call via `client.external("name")`. */
import { request } from './apiClient';

export interface DomainServiceResponse {
  id: string;
  api_name: string;
  display_name: string;
  description?: string | null;
  context_id: string;
  context_name: string;
  /** `http` = a URL the sandbox calls; `k8s_service` = relayed by the backend via the cluster. */
  kind: 'http' | 'k8s_service';
  base_url?: string | null;
  cluster_id?: string | null;
  namespace?: string | null;
  service?: string | null;
  port?: number | null;
  base_path?: string;
  /** `hmac` signs the body (header `X-OpenKMS-Signature` by default). */
  auth_kind: 'none' | 'bearer' | 'header' | 'hmac';
  auth_header_name?: string | null;
  has_secret: boolean;
  allowed_paths: string[];
  timeout_seconds: number;
  /** Functions and Actions that use this Domain Service. */
  used_by: { id: string; api_name: string; display_name: string; kind: 'function' | 'action' }[];
  created_at: string;
  updated_at: string;
}

export interface K8sClusterOption {
  id: string;
  name: string;
  default_namespace: string;
}

export interface DomainContextResponse {
  id: string;
  api_name: string;
  display_name: string;
  description?: string | null;
  service_count: number;
}

export async function fetchDomainServices(): Promise<DomainServiceResponse[]> {
  return request<DomainServiceResponse[]>('/api/ontology/domain-services');
}

export async function fetchDomainContexts(): Promise<DomainContextResponse[]> {
  return request<DomainContextResponse[]>('/api/ontology/domain-services/contexts');
}

export async function createDomainContext(data: {
  api_name: string;
  display_name: string;
  description?: string;
}): Promise<DomainContextResponse> {
  return request<DomainContextResponse>('/api/ontology/domain-services/contexts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function fetchClusterOptions(): Promise<K8sClusterOption[]> {
  return request<K8sClusterOption[]>('/api/ontology/domain-services/k8s-clusters');
}

export async function createDomainService(data: {
  api_name: string;
  display_name: string;
  description?: string;
  context_id?: string;
  kind: 'http' | 'k8s_service';
  base_url?: string;
  cluster_id?: string;
  namespace?: string;
  service?: string;
  port?: number;
  base_path?: string;
  auth_kind: string;
  auth_header_name?: string;
  secret?: string;
  allowed_paths: string[];
  timeout_seconds?: number;
}): Promise<DomainServiceResponse> {
  return request<DomainServiceResponse>('/api/ontology/domain-services', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function updateDomainService(
  id: string,
  data: {
    display_name?: string;
    description?: string;
    context_id?: string;
    kind?: 'http' | 'k8s_service';
    base_url?: string;
    cluster_id?: string;
    namespace?: string;
    service?: string;
    port?: number;
    base_path?: string;
    auth_kind?: string;
    auth_header_name?: string;
    /** Omit to keep the stored secret; send '' to clear it. */
    secret?: string;
    allowed_paths?: string[];
    timeout_seconds?: number;
  }
): Promise<DomainServiceResponse> {
  return request<DomainServiceResponse>(`/api/ontology/domain-services/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export async function deleteDomainService(id: string): Promise<void> {
  await request<void>(`/api/ontology/domain-services/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
