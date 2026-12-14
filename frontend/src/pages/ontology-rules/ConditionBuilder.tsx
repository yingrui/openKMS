import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { ConditionDraft, ClauseDraft } from './conditionForm';

export function ConditionBuilder({
  value,
  onChange,
  fieldOptions,
  linkOptions,
  transitiveOptions = [],
  linkFields = {},
  disabled,
}: {
  value: ConditionDraft;
  onChange: (next: ConditionDraft) => void;
  fieldOptions: string[];
  linkOptions: string[];
  transitiveOptions?: string[];
  /** For each link, the properties of the type it points at — the fields a hop's filter may name. */
  linkFields?: Record<string, string[]>;
  disabled?: boolean;
}) {
  const { t } = useTranslation('ontologyRules');

  const patchClause = (index: number, patch: Partial<ClauseDraft>) => {
    const conditions = value.conditions.map((clause, i) => (i === index ? { ...clause, ...patch } : clause));
    onChange({ ...value, conditions });
  };

  const addClause = () => {
    onChange({
      ...value,
      conditions: [
        ...value.conditions,
        { kind: 'field', field: fieldOptions[0] ?? '', op: '=', value: '' },
      ],
    });
  };

  const removeClause = (index: number) => {
    onChange({ ...value, conditions: value.conditions.filter((_, i) => i !== index) });
  };

  const changeKind = (index: number, kind: ClauseDraft['kind']) => {
    if (kind === 'field') {
      patchClause(index, { kind, field: fieldOptions[0] ?? '', op: '=', value: '' });
      return;
    }
    if (kind === 'exists') {
      patchClause(index, { kind, link: linkOptions[0] ?? '', field: undefined, op: undefined, value: undefined });
      return;
    }
    if (kind === 'path') {
      patchClause(index, {
        kind,
        linkChain: [{ link: linkOptions[0] ?? '' }],
        agg: 'count',
        op: '>=',
        value: 1,
        field: undefined,
        link: undefined,
      });
      return;
    }
    if (kind === 'traverse') {
      patchClause(index, {
        kind,
        link: transitiveOptions[0] ?? linkOptions[0] ?? '',
        maxHops: 2,
        agg: 'count',
        op: '>=',
        value: 1,
        field: undefined,
        linkChain: undefined,
      });
      return;
    }
    patchClause(index, {
      kind,
      link: linkOptions[0] ?? '',
      agg: 'count',
      op: '>=',
      value: 0,
      field: undefined,
    });
  };

  return (
    <div className="rule-condition">
      <div className="rule-condition__match">
        <select
          className="ds-control"
          value={value.match}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, match: e.target.value as 'all' | 'any' })}
          aria-label={t('overview.condition')}
        >
          <option value="all">{t('overview.matchAll')}</option>
          <option value="any">{t('overview.matchAny')}</option>
        </select>
      </div>

      {value.conditions.map((clause, index) => (
        <div className="rule-condition__clause" key={index}>
          <select
            className="ds-control rule-condition__kind"
            value={clause.kind}
            disabled={disabled}
            onChange={(e) => changeKind(index, e.target.value as ClauseDraft['kind'])}
            aria-label={t('overview.clauseField')}
          >
            <option value="field">{t('clause.field')}</option>
            <option value="exists">{t('clause.exists')}</option>
            <option value="count">{t('clause.count')}</option>
            <option value="sum">{t('clause.sum')}</option>
            <option value="path">{t('clause.path')}</option>
            <option value="traverse">{t('clause.traverse')}</option>
          </select>

          {clause.kind === 'field' ? (
            <>
              <select
                className="ds-control"
                value={clause.field ?? ''}
                disabled={disabled}
                onChange={(e) => patchClause(index, { field: e.target.value })}
              >
                {fieldOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                className="ds-control rule-condition__op"
                value={clause.op ?? '='}
                disabled={disabled}
                onChange={(e) => patchClause(index, { op: e.target.value })}
              >
                {['=', '!=', '>', '>=', '<', '<='].map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              <input
                className="ds-control"
                value={String(clause.value ?? '')}
                disabled={disabled}
                onChange={(e) => patchClause(index, { value: e.target.value })}
              />
            </>
          ) : null}

          {clause.kind === 'exists' ? (
            <select
              className="ds-control"
              value={clause.link ?? ''}
              disabled={disabled}
              onChange={(e) => patchClause(index, { link: e.target.value })}
            >
              {linkOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          ) : null}

          {clause.kind === 'path' ? (
            <span className="rule-condition__chain">
              <span className="rule-condition__hops">
              {(clause.linkChain ?? [{ link: '' }]).map((hop, hopIndex) => {
                const hopFieldOptions = linkFields[hop.link] ?? fieldOptions;
                const setHop = (patch: Partial<typeof hop>) =>
                  patchClause(index, {
                    linkChain: (clause.linkChain ?? [{ link: '' }]).map((entry, i) =>
                      i === hopIndex ? { ...entry, ...patch } : entry,
                    ),
                  });
                return (
                  <span className="rule-condition__hop" key={hopIndex}>
                    {hopIndex > 0 ? <span className="rule-condition__arrow">→</span> : null}
                    <select
                      className="ds-control"
                      value={hop.link}
                      disabled={disabled}
                      onChange={(e) => setHop({ link: e.target.value, where: undefined })}
                      aria-label={t('overview.hopLink')}
                    >
                      {linkOptions.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    {hop.where ? (
                      <>
                        <input
                          className="ds-control rule-condition__hop-field"
                          value={hop.where.field}
                          list={`hop-fields-${index}-${hopIndex}`}
                          disabled={disabled}
                          placeholder={t('overview.hopFilterField')}
                          aria-label={t('overview.hopFilterField')}
                          onChange={(e) =>
                            setHop({ where: { ...hop.where!, field: e.target.value } })
                          }
                        />
                        <datalist id={`hop-fields-${index}-${hopIndex}`}>
                          {hopFieldOptions.map((name) => (
                            <option key={name} value={name} />
                          ))}
                        </datalist>
                        <select
                          className="ds-control rule-condition__op"
                          value={hop.where.op}
                          disabled={disabled}
                          onChange={(e) => setHop({ where: { ...hop.where!, op: e.target.value } })}
                          aria-label={t('overview.clauseField')}
                        >
                          {['=', '!=', '>', '>=', '<', '<='].map((op) => (
                            <option key={op} value={op}>
                              {op}
                            </option>
                          ))}
                        </select>
                        <input
                          className="ds-control rule-condition__hop-value"
                          value={String(hop.where.value ?? '')}
                          disabled={disabled}
                          onChange={(e) =>
                            setHop({ where: { ...hop.where!, value: e.target.value } })
                          }
                        />
                        <button
                          type="button"
                          className="rule-condition__drop"
                          onClick={() => setHop({ where: undefined })}
                          disabled={disabled}
                          aria-label={t('overview.removeHopFilter')}
                        >
                          ×
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="rule-condition__drop"
                        onClick={() => setHop({ where: { field: hopFieldOptions[0] ?? '', op: '=', value: '' } })}
                        disabled={disabled}
                        title={t('overview.addHopFilter')}
                        aria-label={t('overview.addHopFilter')}
                      >
                        +
                      </button>
                    )}
                    {hopIndex > 0 ? (
                      <button
                        type="button"
                        className="rule-condition__drop"
                        onClick={() =>
                          patchClause(index, {
                            linkChain: (clause.linkChain ?? []).filter((_, i) => i !== hopIndex),
                          })
                        }
                        disabled={disabled}
                        aria-label={t('overview.removeHop')}
                      >
                        ×
                      </button>
                    ) : null}
                  </span>
                );
              })}
              {(clause.linkChain ?? [{ link: '' }]).length < 4 ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    patchClause(index, {
                      linkChain: [...(clause.linkChain ?? [{ link: '' }]), { link: linkOptions[0] ?? '' }],
                    })
                  }
                  disabled={disabled}
                >
                  + {t('overview.addHop')}
                </button>
              ) : null}
              </span>
              {/* The count comparison belongs to the chain, not to the last hop: on its own line, labelled, so
                  ">= 1" does not read as another hop's filter. */}
              <span className="rule-condition__agg">
                <span className="rule-condition__agg-label">{t('overview.objectsReached')}</span>
                <select
                  className="ds-control rule-condition__op"
                  value={clause.op ?? '>='}
                  disabled={disabled}
                  onChange={(e) => patchClause(index, { op: e.target.value })}
                  aria-label={t('overview.objectsReached')}
                >
                  {['>=', '>', '<=', '<', '='].map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
                <input
                  className="ds-control rule-condition__hops-count"
                  value={String(clause.value ?? '')}
                  disabled={disabled}
                  onChange={(e) => patchClause(index, { value: e.target.value })}
                />
              </span>
            </span>
          ) : null}

          {clause.kind === 'traverse' ? (
            <>
              <select
                className="ds-control"
                value={clause.link ?? ''}
                disabled={disabled}
                onChange={(e) => patchClause(index, { link: e.target.value })}
              >
                {(transitiveOptions.length > 0 ? transitiveOptions : linkOptions).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <input
                className="ds-control rule-condition__op"
                type="number"
                min={1}
                max={3}
                value={clause.maxHops ?? 1}
                disabled={disabled}
                onChange={(e) => patchClause(index, { maxHops: Number(e.target.value) })}
                aria-label={t('overview.maxHops')}
              />
              <span className="rule-condition__unit">{t('overview.hopsUnit')}</span>
              <select
                className="ds-control rule-condition__op"
                value={clause.op ?? '>='}
                disabled={disabled}
                onChange={(e) => patchClause(index, { op: e.target.value })}
              >
                {['>=', '>', '<=', '<', '='].map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              <input
                className="ds-control"
                value={String(clause.value ?? '')}
                disabled={disabled}
                onChange={(e) => patchClause(index, { value: e.target.value })}
              />
            </>
          ) : null}

          {clause.kind === 'count' || clause.kind === 'sum' ? (
            <>
              <select
                className="ds-control"
                value={clause.link ?? ''}
                disabled={disabled}
                onChange={(e) => patchClause(index, { link: e.target.value })}
              >
                {linkOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              {clause.kind === 'sum' ? (
                <select
                  className="ds-control"
                  value={clause.field ?? ''}
                  disabled={disabled}
                  onChange={(e) => patchClause(index, { field: e.target.value })}
                >
                  {fieldOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : null}
              <select
                className="ds-control rule-condition__op"
                value={clause.op ?? '>='}
                disabled={disabled}
                onChange={(e) => patchClause(index, { op: e.target.value })}
              >
                {['>=', '>', '<=', '<', '='].map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
              <input
                className="ds-control"
                value={String(clause.value ?? '')}
                disabled={disabled}
                onChange={(e) => patchClause(index, { value: e.target.value })}
              />
            </>
          ) : null}

          <button
            type="button"
            className="btn btn-secondary rule-condition__remove"
            onClick={() => removeClause(index)}
            disabled={disabled || value.conditions.length <= 1}
            aria-label={t('overview.removeClause')}
          >
            <Trash2 size={16} aria-hidden />
          </button>
        </div>
      ))}

      <div>
        <button type="button" className="btn btn-secondary" onClick={addClause} disabled={disabled}>
          <Plus size={16} aria-hidden />
          {t('overview.addClause')}
        </button>
      </div>
    </div>
  );
}
