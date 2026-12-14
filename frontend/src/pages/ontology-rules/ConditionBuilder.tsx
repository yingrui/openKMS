import { useTranslation } from 'react-i18next';
import { Plus, Trash2, X } from 'lucide-react';
import type { ConditionDraft, ClauseDraft } from './conditionForm';

const OPS = ['=', '!=', '>', '>=', '<', '<='];
const COUNT_OPS = ['>=', '>', '<=', '<', '='];

/** The chain of links a `path` clause walks, in order. Each hop carries an optional filter. */
function HopsEditor({
  hops,
  onChange,
  linkOptions,
  linkFields,
  fieldOptions,
  disabled,
}: {
  hops: { link: string; where?: { field: string; op: string; value: string | number } }[];
  onChange: (next: { link: string; where?: { field: string; op: string; value: string | number } }[]) => void;
  linkOptions: string[];
  linkFields: Record<string, string[]>;
  fieldOptions: string[];
  disabled?: boolean;
}) {
  const { t } = useTranslation('ontologyRules');
  const patch = (index: number, next: Partial<typeof hops[number]>) =>
    onChange(hops.map((hop, i) => (i === index ? { ...hop, ...next } : hop)));

  return (
    <div className="rule-condition__hops">
      {hops.map((hop, index) => {
        const fields = linkFields[hop.link] ?? fieldOptions;
        return (
          <div className="rule-condition__hop" key={index}>
            <span className="rule-condition__step">{index + 1}</span>
            <select
              className="ds-control rule-condition__hop-link"
              value={hop.link}
              disabled={disabled}
              onChange={(e) => patch(index, { link: e.target.value, where: undefined })}
              aria-label={t('overview.hopLink')}
            >
              {linkOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            {hop.where ? (
              <span className="rule-condition__where">
                <span className="rule-condition__where-label">{t('overview.hopFilterPrefix')}</span>
                <input
                  className="ds-control rule-condition__where-field"
                  value={hop.where.field}
                  list={`hop-fields-${index}`}
                  disabled={disabled}
                  placeholder={t('overview.hopFilterField')}
                  aria-label={t('overview.hopFilterField')}
                  onChange={(e) => patch(index, { where: { ...hop.where!, field: e.target.value } })}
                />
                <datalist id={`hop-fields-${index}`}>
                  {fields.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <select
                  className="ds-control rule-condition__op"
                  value={hop.where.op}
                  disabled={disabled}
                  onChange={(e) => patch(index, { where: { ...hop.where!, op: e.target.value } })}
                  aria-label={t('overview.clauseField')}
                >
                  {OPS.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </select>
                <input
                  className="ds-control rule-condition__where-value"
                  value={String(hop.where.value ?? '')}
                  disabled={disabled}
                  onChange={(e) => patch(index, { where: { ...hop.where!, value: e.target.value } })}
                />
                <button
                  type="button"
                  className="rule-condition__icon-btn"
                  onClick={() => patch(index, { where: undefined })}
                  disabled={disabled}
                  title={t('overview.removeHopFilter')}
                  aria-label={t('overview.removeHopFilter')}
                >
                  <X size={14} aria-hidden />
                </button>
              </span>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => patch(index, { where: { field: fields[0] ?? '', op: '=', value: '' } })}
                disabled={disabled}
              >
                {t('overview.addHopFilter')}
              </button>
            )}

            {hops.length > 1 ? (
              <button
                type="button"
                className="rule-condition__icon-btn"
                onClick={() => onChange(hops.filter((_, i) => i !== index))}
                disabled={disabled}
                title={t('overview.removeHop')}
                aria-label={t('overview.removeHop')}
              >
                <Trash2 size={14} aria-hidden />
              </button>
            ) : null}
          </div>
        );
      })}
      {hops.length < 4 ? (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => onChange([...hops, { link: linkOptions[0] ?? '' }])}
          disabled={disabled}
        >
          <Plus size={14} aria-hidden />
          {t('overview.addHop')}
        </button>
      ) : null}
    </div>
  );
}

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
    onChange({
      ...value,
      conditions: value.conditions.map((clause, i) => (i === index ? { ...clause, ...patch } : clause)),
    });
  };

  const removeClause = (index: number) => {
    onChange({ ...value, conditions: value.conditions.filter((_, i) => i !== index) });
  };

  const addClause = () => {
    onChange({
      ...value,
      conditions: [...value.conditions, { kind: 'field', field: fieldOptions[0] ?? '', op: '=', value: '' }],
    });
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

  const relSelect = (value: string, onPick: (name: string) => void, names = linkOptions) => (
    <select
      className="ds-control rule-condition__link"
      value={value}
      disabled={disabled}
      onChange={(e) => onPick(e.target.value)}
    >
      {names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </select>
  );

  const countOps = (op: string, onPick: (op: string) => void) => (
    <select
      className="ds-control rule-condition__op"
      value={op}
      disabled={disabled}
      onChange={(e) => onPick(e.target.value)}
    >
      {COUNT_OPS.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );

  const numberInput = (value: string | number | undefined, onPick: (value: string) => void, cls = '') => (
    <input
      className={`ds-control ${cls}`}
      value={String(value ?? '')}
      disabled={disabled}
      onChange={(e) => onPick(e.target.value)}
    />
  );

  return (
    <div className="rule-condition">
      {value.conditions.map((clause, index) => (
        <div className="rule-condition__clause" key={index}>
          <div className="rule-condition__clause-head">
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
            <button
              type="button"
              className="rule-condition__icon-btn"
              onClick={() => removeClause(index)}
              disabled={disabled || value.conditions.length <= 1}
              title={t('overview.removeClause')}
              aria-label={t('overview.removeClause')}
            >
              <Trash2 size={15} aria-hidden />
            </button>
          </div>

          <div className="rule-condition__clause-body">
            {clause.kind === 'field' ? (
              <>
                <select
                  className="ds-control rule-condition__link"
                  value={clause.field ?? ''}
                  disabled={disabled}
                  onChange={(e) => patchClause(index, { field: e.target.value })}
                  aria-label={t('overview.clauseField')}
                >
                  {fieldOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                {countOps(clause.op ?? '=', (op) => patchClause(index, { op }))}
                {numberInput(clause.value, (v) => patchClause(index, { value: v }))}
              </>
            ) : null}

            {clause.kind === 'exists' ? (
              relSelect(clause.link ?? '', (link) => patchClause(index, { link }))
            ) : null}

            {clause.kind === 'count' || clause.kind === 'sum' ? (
              <>
                {relSelect(clause.link ?? '', (link) => patchClause(index, { link }))}
                {clause.kind === 'sum' ? (
                  <select
                    className="ds-control rule-condition__link"
                    value={clause.field ?? ''}
                    disabled={disabled}
                    onChange={(e) => patchClause(index, { field: e.target.value })}
                    aria-label={t('overview.sumField')}
                  >
                    {fieldOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : null}
                {countOps(clause.op ?? '>=', (op) => patchClause(index, { op }))}
                {numberInput(clause.value, (v) => patchClause(index, { value: v }))}
              </>
            ) : null}

            {clause.kind === 'traverse' ? (
              <>
                {relSelect(
                  clause.link ?? '',
                  (link) => patchClause(index, { link }),
                  transitiveOptions.length > 0 ? transitiveOptions : linkOptions,
                )}
                <span className="rule-condition__where">
                  <input
                    className="ds-control rule-condition__where-value"
                    type="number"
                    min={1}
                    max={3}
                    value={clause.maxHops ?? 1}
                    disabled={disabled}
                    onChange={(e) => patchClause(index, { maxHops: Number(e.target.value) })}
                    aria-label={t('overview.maxHops')}
                  />
                  <span className="rule-condition__where-label">{t('overview.hopsUnit')}</span>
                </span>
                {countOps(clause.op ?? '>=', (op) => patchClause(index, { op }))}
                {numberInput(clause.value, (v) => patchClause(index, { value: v }))}
              </>
            ) : null}

            {clause.kind === 'path' ? (
              <>
                <HopsEditor
                  hops={clause.linkChain ?? [{ link: '' }]}
                  onChange={(linkChain) => patchClause(index, { linkChain })}
                  linkOptions={linkOptions}
                  linkFields={linkFields}
                  fieldOptions={fieldOptions}
                  disabled={disabled}
                />
                <div className="rule-condition__where">
                  <span className="rule-condition__where-label">{t('overview.endsWith')}</span>
                  {countOps(clause.op ?? '>=', (op) => patchClause(index, { op }))}
                  {numberInput(clause.value, (v) => patchClause(index, { value: v }), 'rule-condition__where-value')}
                  <span className="rule-condition__where-label">{t('overview.objectsUnit')}</span>
                </div>
              </>
            ) : null}
          </div>
        </div>
      ))}

      <div className="rule-condition__footer">
        <span className="rule-condition__match-row">
          <span className="rule-condition__hint">{t('overview.matchPrefix')}</span>
          <select
            className="ds-control rule-condition__match"
            value={value.match}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, match: e.target.value as 'all' | 'any' })}
            aria-label={t('overview.condition')}
          >
            <option value="all">{t('overview.matchAll')}</option>
            <option value="any">{t('overview.matchAny')}</option>
          </select>
        </span>
        <button type="button" className="btn btn-secondary" onClick={addClause} disabled={disabled}>
          <Plus size={16} aria-hidden />
          {t('overview.addClause')}
        </button>
      </div>
    </div>
  );
}
