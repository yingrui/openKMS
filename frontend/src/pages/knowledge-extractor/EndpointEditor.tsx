import { useTranslation } from 'react-i18next';
import type { ExtractorCandidate } from '../../data/knowledgeExtractorApi';
import type { EndpointDraft } from './candidateModel';

export function EndpointEditor({
  label,
  draft,
  onChange,
  objectCandidates,
}: {
  label: string;
  draft: EndpointDraft;
  onChange: (next: EndpointDraft) => void;
  objectCandidates: ExtractorCandidate[];
}) {
  const { t } = useTranslation('knowledgeExtractor');
  return (
    <div className="ke-mapping-card">
      <span className="ke-subtitle">{label}</span>
      <div className="ke-mapping-row">
        <select
          className="ds-control"
          aria-label={t('endpointKind')}
          value={draft.kind}
          onChange={(e) =>
            onChange({
              ...draft,
              kind: e.target.value as EndpointDraft['kind'],
              object_id: '',
              candidate_id: '',
            })
          }
        >
          <option value="existing">{t('existingObject')}</option>
          <option value="candidate">{t('thisRunCandidate')}</option>
        </select>
        {draft.kind === 'existing' ? (
          <input
            className="ds-control"
            aria-label={t('existingObjectId')}
            placeholder={t('existingObjectId')}
            value={draft.object_id}
            onChange={(e) => onChange({ ...draft, object_id: e.target.value })}
          />
        ) : (
          <select
            className="ds-control"
            aria-label={t('thisRunCandidate')}
            value={draft.candidate_id}
            onChange={(e) => onChange({ ...draft, candidate_id: e.target.value })}
          >
            <option value="">—</option>
            {objectCandidates.map((other) => (
              <option key={other.id} value={other.id}>
                {other.key_value ||
                  String(
                    (other.data?.properties as Record<string, unknown> | undefined)?.name ?? '',
                  ) ||
                  other.id}
              </option>
            ))}
          </select>
        )}
      </div>
      {draft.kind === 'existing' && draft.possible_matches.length > 0 ? (
        <div className="ke-decision-actions">
          <span className="ke-hint">{t('possibleMatches')}</span>
          {draft.possible_matches.map((match) => (
            <button
              key={match.id}
              type="button"
              className="btn btn-secondary"
              onClick={() => onChange({ ...draft, object_id: match.id })}
            >
              {t('useMatch')} {match.label || match.id}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
