import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EntityViewField } from '../shared/EntityViewShell';

/**
 * How an action behaves in an exploration, declared on the action.
 *
 * Everything here changes what the Explorer may offer — whether the action is listed at all, whether it can run over a
 * whole set, whether a cell can be edited in place. The UI never infers these from the rule type, so they are edited
 * where the action is defined, next to its rule and its webhook.
 *
 * The value is kept as the full `parameters` object: this fieldset knows the keys it owns and leaves everything else
 * (`fields`, `object_refs`, `object_params`) untouched.
 */
export function ActionBehaviourFields({
  parameters,
  onChange,
}: {
  parameters: unknown;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation('ontology');
  const params = (parameters && !Array.isArray(parameters) ? parameters : {}) as Record<string, unknown>;
  /* Uncontrolled after mount: the form is filled when the page saves, so it reads the state below. */
  const [criteria, setCriteria] = useState(listOf(params.submission_criteria).join(', '));
  const [permissions, setPermissions] = useState(listOf(params.submission_permissions).join(', '));
  const [inlineProp, setInlineProp] = useState(
    typeof params.inline_edit === 'object' && params.inline_edit
      ? String((params.inline_edit as Record<string, unknown>).prop ?? '')
      : ''
  );
  /* `exclusive` names the property and the group it is exclusive within: the executor clears the previous holder. */
  const [exclusiveProp, setExclusiveProp] = useState(
    typeof params.exclusive === 'object' && params.exclusive
      ? String((params.exclusive as Record<string, unknown>).prop ?? '')
      : ''
  );
  const [exclusiveWithin, setExclusiveWithin] = useState(
    typeof params.exclusive === 'object' && params.exclusive && Array.isArray((params.exclusive as Record<string, unknown>).within)
      ? ((params.exclusive as Record<string, unknown>).within as unknown[]).join(', ')
      : ''
  );
  const [batch, setBatch] = useState(params.batch === true);

  const emit = (patch: Partial<Record<string, unknown>>) => {
    const next = { ...params, ...patch };
    /* Clearing a flag deletes the key: a stored `false` and an absent key would read differently later. */
    for (const [key, present] of [
      ['submission_criteria', criteria.trim() !== ''],
      ['submission_permissions', permissions.trim() !== ''],
      ['inline_edit', inlineProp.trim() !== ''],
      ['exclusive', exclusiveProp.trim() !== ''],
      ['batch', batch],
    ] as const) {
      if (!present && key in next && !(key in patch)) delete next[key];
    }
    onChange(next);
  };

  return (
    <fieldset className="object-type-create-wizard__intent">
      <legend>{t('actions.behaviour')}</legend>
      <p className="ds-dialog__hint">{t('actions.behaviourHint')}</p>
      <EntityViewField label={t('actions.criteria')} hint={t('actions.criteriaHint')}>
        <input
          className="ds-control"
          value={criteria}
          placeholder={t('actions.criteriaExample')}
          onChange={(event) => {
            setCriteria(event.target.value);
            emit({
              submission_criteria: event.target.value
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean),
            });
          }}
        />
      </EntityViewField>
      <EntityViewField label={t('actions.permissions')} hint={t('actions.permissionsHint')}>
        <input
          className="ds-control"
          value={permissions}
          placeholder={t('actions.permissionsExample')}
          onChange={(event) => {
            setPermissions(event.target.value);
            emit({
              submission_permissions: event.target.value
                .split(',')
                .map((part) => part.trim())
                .filter(Boolean),
            });
          }}
        />
      </EntityViewField>
      <EntityViewField label={t('actions.inlineEdit')} hint={t('actions.inlineEditHint')}>
        <input
          className="ds-control"
          value={inlineProp}
          placeholder={t('actions.inlineEditExample')}
          onChange={(event) => {
            setInlineProp(event.target.value);
            emit({ inline_edit: event.target.value.trim() ? { prop: event.target.value.trim() } : undefined });
          }}
        />
      </EntityViewField>
      <EntityViewField label={t('actions.exclusive')} hint={t('actions.exclusiveHint')}>
        <div className="object-type-create-wizard__pair">
          <input
            className="ds-control"
            value={exclusiveProp}
            placeholder={t('actions.exclusivePropExample')}
            onChange={(event) => {
              setExclusiveProp(event.target.value);
              emit({
                exclusive: event.target.value.trim()
                  ? { prop: event.target.value.trim(), within: splitList(exclusiveWithin) }
                  : undefined,
              });
            }}
          />
          <input
            className="ds-control"
            value={exclusiveWithin}
            placeholder={t('actions.exclusiveWithinExample')}
            onChange={(event) => {
              setExclusiveWithin(event.target.value);
              emit({
                exclusive: exclusiveProp.trim()
                  ? { prop: exclusiveProp.trim(), within: splitList(event.target.value) }
                  : undefined,
              });
            }}
          />
        </div>
      </EntityViewField>
      <label className="object-type-create-wizard__checkbox">
        <input
          type="checkbox"
          className="ds-checkbox"
          checked={batch}
          onChange={() => {
            const next = !batch;
            setBatch(next);
            emit({ batch: next });
          }}
        />
        <span>{t('actions.batch')}</span>
      </label>
    </fieldset>
  );
}

function listOf(value: unknown): string[] {
  return Array.isArray(value) ? value.map((entry) => String(entry)) : [];
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}
