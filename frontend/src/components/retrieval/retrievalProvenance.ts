/**
 * Does this search result carry a retrieval trace worth showing?
 *
 * Kept next to the panel that asks it rather than in the chat utilities: the panel is the only
 * caller, and the question is about retrieval debug output — not about a conversation.
 */
import type { SearchResult } from '../../data/knowledgeBasesApi';

export function kbHasRetrievalProvenance(s: SearchResult): boolean {
  if (s.chunk_index != null && s.chunk_index !== undefined) return true;
  if (s.retrieval_mode) return true;
  const d = s.retrieval_debug;
  if (d && typeof d === 'object' && Object.keys(d).length > 0) return true;
  return false;
}
