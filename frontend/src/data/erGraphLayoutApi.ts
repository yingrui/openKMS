/** ER diagram arrangement — one saved layout per scope, shared by every reader. */
import { request } from './apiClient';

export interface ErGraphLayout {
  /** `catalog`, `dataset:<id>` or `model:<id>`. */
  scope: string;
  /** Moved boxes only: `{ datasetId: { x, y } }`. */
  positions: Record<string, { x: number; y: number }>;
  /** Dataset ids whose boxes are folded shut. */
  collapsed: string[];
}

export async function fetchErGraphLayout(scope: string): Promise<ErGraphLayout> {
  return request<ErGraphLayout>('/api/er-graph-layouts', { query: { scope } });
}

export async function saveErGraphLayout(
  scope: string,
  layout: Omit<ErGraphLayout, 'scope'>,
): Promise<ErGraphLayout> {
  return request<ErGraphLayout>('/api/er-graph-layouts', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, ...layout }),
  });
}
