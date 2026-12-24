import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Dialog, FormField } from '../../styles/design-system';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import {
  createManualExtractorCandidate,
  type CandidateKind,
  type ExtractorRun,
} from '../../data/knowledgeExtractorApi';
import './KnowledgeExtractor.scss';

function parseValue(type: string, raw: string): unknown {
  if ((type === 'number' || type === 'integer') && raw.trim() !== '' && !Number.isNaN(Number(raw)))
    return Number(raw);
  if (type === 'boolean') return raw === 'true';
  return raw;
}

export function ManualCandidateDialog({
  open,
  run,
  objectTypes,
  linkTypes,
  actionTypes,
  onClose,
  onCreated,
}: {
  open: boolean;
  run: ExtractorRun;
  objectTypes: ObjectTypeResponse[];
  linkTypes: LinkTypeResponse[];
  actionTypes: OntologyActionTypeResponse[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const [kind, setKind] = useState<CandidateKind>('object');
  const [typeId, setTypeId] = useState('');
  const [runItemId, setRunItemId] = useState('');
  const [quote, setQuote] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [sourceObjectId, setSourceObjectId] = useState('');
  const [targetObjectId, setTargetObjectId] = useState('');
  const [actionTargetId, setActionTargetId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind('object');
    setTypeId('');
    setRunItemId('');
    setQuote('');
    setValues({});
    setSourceObjectId('');
    setTargetObjectId('');
    setActionTargetId('');
  }, [open]);

  const selectedObjectType = objectTypes.find((item) => item.id === typeId);
  const selectedAction = actionTypes.find((item) => item.id === typeId);
  const actionParamProps = useMemo<Record<string, { type?: string }>>(() => {
    const props = (selectedAction?.input_schema?.properties ?? {}) as Record<
      string,
      { type?: string }
    >;
    const out: Record<string, { type?: string }> = {};
    for (const [key, value] of Object.entries(props)) {
      if (key !== 'object_id') out[key] = value;
    }
    return out;
  }, [selectedAction]);

  const options = useMemo(() => {
    if (kind === 'object') return objectTypes.map((item) => ({ id: item.id, name: item.name }));
    if (kind === 'link') return linkTypes.map((item) => ({ id: item.id, name: item.name }));
    return actionTypes.map((item) => ({ id: item.id, name: item.display_name }));
  }, [kind, objectTypes, linkTypes, actionTypes]);

  const submit = async () => {
    if (!typeId) {
      toast.error(t('candidateType'));
      return;
    }
    const body: Record<string, unknown> = {
      kind,
      type_id: typeId,
      run_item_id: runItemId || null,
      quote: quote.trim() || null,
    };
    if (kind === 'object') {
      const props: Record<string, unknown> = {};
      for (const [key, raw] of Object.entries(values)) {
        if (raw.trim() !== '')
          props[key] = parseValue(
            selectedObjectType?.properties.find((p) => p.name === key)?.type ?? 'string',
            raw,
          );
      }
      body.data = { properties: props };
    } else if (kind === 'link') {
      body.link_source_ref = { kind: 'existing', object_id: sourceObjectId.trim() };
      body.link_target_ref = { kind: 'existing', object_id: targetObjectId.trim() };
    } else {
      const params: Record<string, unknown> = {};
      for (const [key, raw] of Object.entries(values)) {
        if (raw.trim() !== '')
          params[key] = parseValue(actionParamProps[key]?.type ?? 'string', raw);
      }
      body.data = { params };
      if (selectedAction?.rule_type !== 'object_create') {
        body.action_target = { kind: 'existing', object_id: actionTargetId.trim() };
      }
    }
    setBusy(true);
    try {
      await createManualExtractorCandidate(run.id, body as never);
      toast.success(t('created'));
      onCreated();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      closeDisabled={busy}
      title={t('addCandidate')}
      closeAriaLabel={t('cancel')}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !typeId}
            onClick={() => void submit()}
          >
            {busy ? t('creating') : t('createCandidate')}
          </button>
        </>
      }
    >
      <FormField label={t('candidateKind')}>
        <select
          className="ds-control"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as CandidateKind);
            setTypeId('');
            setValues({});
          }}
        >
          <option value="object">{t('kindObject')}</option>
          <option value="link">{t('kindLink')}</option>
          <option value="action">{t('kindAction')}</option>
        </select>
      </FormField>
      <FormField label={t('candidateType')}>
        <select
          className="ds-control"
          value={typeId}
          onChange={(e) => {
            setTypeId(e.target.value);
            setValues({});
          }}
        >
          <option value="">—</option>
          {options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label={t('sourceItem')}>
        <select
          className="ds-control"
          value={runItemId}
          onChange={(e) => setRunItemId(e.target.value)}
        >
          <option value="">{t('noSource')}</option>
          {run.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title || item.source_id}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label={t('quoteOptional')}>
        <input value={quote} onChange={(e) => setQuote(e.target.value)} />
      </FormField>
      {kind === 'object' && selectedObjectType
        ? selectedObjectType.properties.map((prop) => (
            <FormField key={prop.name} label={prop.name}>
              <input
                value={values[prop.name] ?? ''}
                onChange={(e) => setValues({ ...values, [prop.name]: e.target.value })}
              />
            </FormField>
          ))
        : null}
      {kind === 'link' ? (
        <>
          <FormField label={t('sourceObjectId')}>
            <input value={sourceObjectId} onChange={(e) => setSourceObjectId(e.target.value)} />
          </FormField>
          <FormField label={t('targetObjectId')}>
            <input value={targetObjectId} onChange={(e) => setTargetObjectId(e.target.value)} />
          </FormField>
        </>
      ) : null}
      {kind === 'action' && selectedAction ? (
        <>
          {selectedAction.rule_type !== 'object_create' ? (
            <FormField label={t('actionTargetObjectId')}>
              <input value={actionTargetId} onChange={(e) => setActionTargetId(e.target.value)} />
            </FormField>
          ) : null}
          {Object.entries(actionParamProps).map(([name]) => (
            <FormField key={name} label={name}>
              <input
                value={values[name] ?? ''}
                onChange={(e) => setValues({ ...values, [name]: e.target.value })}
              />
            </FormField>
          ))}
        </>
      ) : null}
    </Dialog>
  );
}
