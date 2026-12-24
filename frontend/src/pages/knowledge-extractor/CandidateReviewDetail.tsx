import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ObjectTypeResponse, LinkTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import {
  decideExtractorCandidate,
  reviseExtractorCandidate,
  type ExtractorCandidate,
  type ExtractorRun,
} from '../../data/knowledgeExtractorApi';
import './KnowledgeExtractor.scss';

interface FieldDef {
  key: string;
  type: string;
}

function parseValue(type: string, raw: string): unknown {
  if (type === 'number' && raw.trim() !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  if (type === 'integer' && raw.trim() !== '' && !Number.isNaN(Number(raw)))
    return Math.trunc(Number(raw));
  if (type === 'boolean') return raw === 'true';
  return raw;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

interface EndpointDraft {
  kind: 'existing' | 'candidate';
  object_id: string;
  candidate_id: string;
  possible_matches: { id: string; label: string }[];
}

function draftFromRef(ref: Record<string, unknown> | null | undefined): EndpointDraft {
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

function payloadFromDraft(draft: EndpointDraft): Record<string, unknown> {
  return draft.kind === 'candidate'
    ? { kind: 'candidate', candidate_id: draft.candidate_id }
    : { kind: 'existing', object_id: draft.object_id.trim() };
}

function EndpointEditor({
  label,
  draft,
  onChange,
  objectCandidates,
  t,
}: {
  label: string;
  draft: EndpointDraft;
  onChange: (next: EndpointDraft) => void;
  objectCandidates: ExtractorCandidate[];
  t: (key: string) => string;
}) {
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
                  String((other.data?.properties as Record<string, unknown> | undefined)?.name ?? '') ||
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

export function CandidateReviewDetail({
  candidate,
  run,
  objectTypes,
  linkTypes,
  actionTypes,
  objectCandidates,
  onUpdated,
}: {
  candidate: ExtractorCandidate;
  run: ExtractorRun;
  objectTypes: ObjectTypeResponse[];
  linkTypes: LinkTypeResponse[];
  actionTypes: OntologyActionTypeResponse[];
  objectCandidates: ExtractorCandidate[];
  onUpdated: () => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const [values, setValues] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceDraft, setSourceDraft] = useState<EndpointDraft>(() => draftFromRef(null));
  const [targetDraft, setTargetDraft] = useState<EndpointDraft>(() => draftFromRef(null));
  const [actionTargetDraft, setActionTargetDraft] = useState<EndpointDraft>(() => draftFromRef(null));

  const typeName = useMemo(() => {
    if (candidate.kind === 'object') {
      return objectTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
    }
    if (candidate.kind === 'link') {
      return linkTypes.find((item) => item.id === candidate.type_id)?.name ?? candidate.type_id;
    }
    return actionTypes.find((item) => item.id === candidate.type_id)?.display_name ?? candidate.type_id;
  }, [candidate, objectTypes, linkTypes, actionTypes]);

  const fields = useMemo<FieldDef[]>(() => {
    const mapping = run.mapping_snapshot as Record<string, unknown>;
    if (candidate.kind === 'object') {
      const objectMappings = (mapping.objects ?? []) as {
        object_type_id: string;
        properties?: Record<string, unknown>;
      }[];
      const om = objectMappings.find((row) => row.object_type_id === candidate.type_id);
      const properties = (candidate.data?.properties ?? {}) as Record<string, unknown>;
      const keys = om?.properties ? Object.keys(om.properties) : Object.keys(properties);
      const ot = objectTypes.find((item) => item.id === candidate.type_id);
      return keys.map((key) => ({
        key,
        type: ot?.properties.find((p) => p.name === key)?.type ?? 'string',
      }));
    }
    if (candidate.kind === 'action') {
      const actionMappings = (mapping.actions ?? []) as {
        action_type_id: string;
        params?: Record<string, unknown>;
      }[];
      const am = actionMappings.find((row) => row.action_type_id === candidate.type_id);
      const params = (candidate.data?.params ?? {}) as Record<string, unknown>;
      const keys = am?.params ? Object.keys(am.params) : Object.keys(params);
      const action = actionTypes.find((item) => item.id === candidate.type_id);
      const schemaProps = (action?.input_schema?.properties ?? {}) as Record<
        string,
        { type?: string }
      >;
      return keys.map((key) => ({ key, type: schemaProps[key]?.type ?? 'string' }));
    }
    return [];
  }, [candidate, run, objectTypes, actionTypes]);

  useEffect(() => {
    const source =
      candidate.kind === 'action'
        ? ((candidate.data?.params ?? {}) as Record<string, unknown>)
        : ((candidate.data?.properties ?? {}) as Record<string, unknown>);
    const next: Record<string, string> = {};
    for (const field of fields) next[field.key] = displayValue(source[field.key]);
    setValues(next);
    setReason('');
    setOverride(false);
    setOverrideReason('');
    setSourceDraft(draftFromRef(candidate.link_source_ref));
    setTargetDraft(draftFromRef(candidate.link_target_ref));
    setActionTargetDraft(
      draftFromRef(
        candidate.action_target ??
          (candidate.possible_matches && candidate.possible_matches.length > 0
            ? { kind: 'unresolved', possible_matches: candidate.possible_matches }
            : null),
      ),
    );
  }, [candidate, fields]);

  const hasIssues = candidate.checks.some((check) => !check.ok);
  const editable = candidate.status === 'pending' || candidate.status === 'accepted';
  const quote = candidate.evidence?.quote;
  const evidenceMissing = Boolean(quote) && candidate.evidence?.start == null;

  const runAction = async (fn: () => Promise<unknown>, okMessage: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(okMessage);
      onUpdated();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevise = () => {
    const payload: Record<string, unknown> = {};
    for (const field of fields) payload[field.key] = parseValue(field.type, values[field.key] ?? '');
    const body: {
      data?: Record<string, unknown>;
      link_source_ref?: Record<string, unknown>;
      link_target_ref?: Record<string, unknown>;
      action_target?: Record<string, unknown>;
      reason?: string;
    } = { reason: reason.trim() || undefined };
    if (candidate.kind === 'object') body.data = { properties: payload };
    if (candidate.kind === 'action') {
      body.data = { params: payload };
      const actionType = actionTypes.find((item) => item.id === candidate.type_id);
      if (actionType?.rule_type !== 'object_create') {
        body.action_target = payloadFromDraft(actionTargetDraft);
      }
    }
    if (candidate.kind === 'link') {
      body.link_source_ref = payloadFromDraft(sourceDraft);
      body.link_target_ref = payloadFromDraft(targetDraft);
    }
    void runAction(
      () => reviseExtractorCandidate(candidate.id, body),
      t('reviseSaved'),
    );
  };

  const handleDecision = (action: 'accept' | 'reject') => {
    if (action === 'accept' && hasIssues) {
      if (!override) {
        toast.error(t('approveNeedsOverride'));
        return;
      }
      if (!overrideReason.trim()) {
        toast.error(t('approveNeedsOverride'));
        return;
      }
    }
    void runAction(
      () =>
        decideExtractorCandidate(candidate.id, {
          action,
          reason: reason.trim() || undefined,
          override: action === 'accept' && override,
          override_reason: action === 'accept' ? overrideReason.trim() || undefined : undefined,
        }),
      action === 'accept' ? t('done') : t('done'),
    );
  };

  const refLabel = (ref: Record<string, unknown> | null | undefined): string => {
    if (!ref) return '—';
    const kind = String(ref.kind ?? '');
    if (kind === 'existing') return `${kind}: ${String(ref.object_id ?? '')}`;
    if (kind === 'candidate') return `${kind}: ${String(ref.candidate_id ?? '')}`;
    const matches = (ref.possible_matches ?? []) as { label?: string; id?: string }[];
    return matches.length
      ? `${kind}: ${matches.map((m) => m.label || m.id).join(', ')}`
      : kind;
  };

  return (
    <div className="ke-review-detail">
      <div className="ke-review-header">
        <h3>{typeName}</h3>
        <span className="ke-review-header__meta">
          {t(`status_${candidate.status}`, { defaultValue: candidate.status })}
          {candidate.source === 'manual' ? ` · ${t('fromManual')}` : ''}
        </span>
      </div>

      {candidate.kind === 'link' ? (
        <div>
          <span className="ke-subtitle">{t('linkEndpoints')}</span>
          {editable ? (
            <>
              <EndpointEditor
                label={t('sourceRef')}
                draft={sourceDraft}
                onChange={setSourceDraft}
                objectCandidates={objectCandidates}
                t={t}
              />
              <EndpointEditor
                label={t('targetRef')}
                draft={targetDraft}
                onChange={setTargetDraft}
                objectCandidates={objectCandidates}
                t={t}
              />
            </>
          ) : (
            <>
              <p className="ke-hint">
                {t('sourceRef')}: {refLabel(candidate.link_source_ref)}
              </p>
              <p className="ke-hint">
                {t('targetRef')}: {refLabel(candidate.link_target_ref)}
              </p>
            </>
          )}
        </div>
      ) : null}

      {candidate.kind === 'action' ? (
        (() => {
          const actionType = actionTypes.find((item) => item.id === candidate.type_id);
          if (!actionType || actionType.rule_type === 'object_create') return null;
          return (
            <div>
              <span className="ke-subtitle">{t('target')}</span>
              {editable ? (
                <EndpointEditor
                  label={t('target')}
                  draft={actionTargetDraft}
                  onChange={setActionTargetDraft}
                  objectCandidates={objectCandidates}
                  t={t}
                />
              ) : (
                <p className="ke-hint">{refLabel(candidate.action_target)}</p>
              )}
            </div>
          );
        })()
      ) : null}

      {fields.length > 0 ? (
        <div>
          <span className="ke-subtitle">{t('fields')}</span>
          {fields.map((field) => (
            <label key={field.key} className="ke-field">
              <span>{field.key}</span>
              <input
                className="ds-control"
                aria-label={field.key}
                disabled={!editable}
                value={values[field.key] ?? ''}
                onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}
              />
              {candidate.before_values &&
              Object.prototype.hasOwnProperty.call(candidate.before_values, field.key) ? (
                <span className="ke-hint">
                  {t('currentValue')}: {displayValue(candidate.before_values[field.key])}
                </span>
              ) : null}
            </label>
          ))}
        </div>
      ) : null}

      {candidate.checks.length > 0 ? (
        <div>
          <span className="ke-subtitle">{t('checks')}</span>
          <ul className="ke-checks">
            {candidate.checks.map((check, index) => (
              <li
                key={`${check.rule}-${index}`}
                className={check.ok ? undefined : 'ke-check-line--fail'}
              >
                {check.ok ? t('checkPassed') : t('checkFailed')} · {check.rule}
                {check.message ? ` — ${check.message}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {quote ? (
        <div>
          <span className="ke-subtitle">{t('evidence')}</span>
          <p className="ke-evidence">{quote}</p>
          {evidenceMissing ? <p className="ke-hint">{t('evidenceMissing')}</p> : null}
        </div>
      ) : null}

      {candidate.apply_error ? (
        <p className="ke-check-line--fail">
          {t('appliedError', { error: candidate.apply_error })}
        </p>
      ) : null}
      {candidate.revert_note ? <p className="ke-hint">{candidate.revert_note}</p> : null}

      {editable ? (
        <div className="ke-decision-actions">
          <input
            className="ds-control"
            aria-label={t('reason')}
            placeholder={t('reason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {hasIssues ? (
            <>
              <label className="ke-check">
                <input
                  type="checkbox"
                  className="ds-checkbox"
                  checked={override}
                  onChange={(e) => setOverride(e.target.checked)}
                />
                {t('overrideAccept')}
              </label>
              <input
                className="ds-control"
                aria-label={t('overrideReason')}
                placeholder={t('overrideReason')}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            </>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void handleRevise()}
          >
            {t('revise')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => handleDecision('accept')}
          >
            {t('accept')}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => handleDecision('reject')}
          >
            {t('reject')}
          </button>
        </div>
      ) : null}

      {candidate.history.length > 0 ? (
        <div>
          <span className="ke-subtitle">{t('history')}</span>
          <ul className="ke-history">
            {candidate.history.map((entry, index) => (
              <li key={index}>
                {String(entry.at ?? '')} · {String(entry.action ?? '')}
                {entry.reason ? ` — ${String(entry.reason)}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
