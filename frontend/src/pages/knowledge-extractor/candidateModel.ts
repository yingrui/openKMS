/** Helpers shared by the review pages: field parsing, endpoint drafts and candidate type names. */
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import type { ExtractorCandidate } from '../../data/knowledgeExtractorApi';

export interface EndpointDraft {
  kind: 'existing' | 'candidate';
  object_id: string;
  candidate_id: string;
  possible_matches: { id: string; label: string }[];
}

export function parseFieldValue(type: string, raw: string): unknown {
  if ((type === 'number' || type === 'integer') && raw.trim() !== '' && !Number.isNaN(Number(raw)))
    return type === 'integer' ? Math.trunc(Number(raw)) : Number(raw);
  if (type === 'boolean') return raw === 'true';
  return raw;
}

export function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

export function draftFromRef(ref: Record<string, unknown> | null | undefined): EndpointDraft {
  const matches = ((ref?.possible_matches ?? []) as { id?: string; label?: string }[]).map(
    (m) => ({ id: String(m.id ?? ''), label: String(m.label ?? m.id ?? '') }),
  );
  if (ref?.kind === 'candidate') {
    return {
      kind: 'candidate',
      object_id: '',
      candidate_id: String(ref.candidate_id ?? ''),
      possible_matches: matches,
    };
  }
  return {
    kind: 'existing',
    object_id: String(ref?.object_id ?? ''),
    candidate_id: '',
    possible_matches: ref?.kind === 'unresolved' ? matches : [],
  };
}

export function payloadFromDraft(draft: EndpointDraft): Record<string, unknown> {
  return draft.kind === 'candidate'
    ? { kind: 'candidate', candidate_id: draft.candidate_id }
    : { kind: 'existing', object_id: draft.object_id.trim() };
}

export function refLabel(ref: Record<string, unknown> | null | undefined): string {
  if (!ref) return '—';
  const kind = String(ref.kind ?? '');
  if (kind === 'existing') return `${kind}: ${String(ref.object_id ?? '')}`;
  if (kind === 'candidate') return `${kind}: ${String(ref.candidate_id ?? '')}`;
  const matches = (ref.possible_matches ?? []) as { label?: string; id?: string }[];
  return matches.length
    ? `${kind}: ${matches.map((m) => m.label || m.id).join(', ')}`
    : kind;
}

export function candidateTypeName(
  candidate: ExtractorCandidate,
  objectTypes: ObjectTypeResponse[],
  linkTypes: LinkTypeResponse[],
  actionTypes: OntologyActionTypeResponse[],
): string {
  if (candidate.kind === 'object') {
    return objectTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
  }
  if (candidate.kind === 'link') {
    return linkTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
  }
  return (
    actionTypes.find((item) => item.id === candidate.type_id)?.display_name ?? candidate.type_id
  );
}
