import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { ObjectTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import {
  PROPERTY_FROMS,
  blankPropertySource,
  propertyFromLabels,
  type ActionMapping,
  type LinkEndpoint,
  type PropertyFrom,
  type PropertySource,
} from './mappingModel';

export function ActionMappingEditor({
  mappings,
  actions,
  objectTypes,
  onChange,
}: {
  mappings: ActionMapping[];
  actions: OntologyActionTypeResponse[];
  objectTypes: ObjectTypeResponse[];
  onChange: (next: ActionMapping[]) => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const fromLabels = propertyFromLabels(t);
  const update = (index: number, patch: Partial<ActionMapping>) => {
    onChange(mappings.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const updateParam = (
    index: number,
    oldName: string,
    newName: string,
    spec: PropertySource,
  ) => {
    onChange(
      mappings.map((row, i) => {
        if (i !== index) return row;
        const params: Record<string, PropertySource> = {};
        for (const [key, value] of Object.entries(row.params)) {
          if (key === oldName) params[newName] = spec;
          else params[key] = value;
        }
        return { ...row, params };
      }),
    );
  };
  const paramNames = (action: OntologyActionTypeResponse | undefined): string[] => {
    if (!action?.input_schema) return [];
    const props = (action.input_schema.properties ?? {}) as Record<string, unknown>;
    return Object.keys(props).filter((name) => name !== 'object_id');
  };
  return (
    <div className="ke-mapping-list">
      {mappings.map((mapping, index) => {
        const action = actions.find((item) => item.id === mapping.action_type_id);
        const available = actions;
        const names = paramNames(action);
        const used = new Set(Object.keys(mapping.params));
        const nextParam = names.find((name) => !used.has(name));
        const isCreate = action?.rule_type === 'object_create';
        return (
          <div key={index} className="ke-mapping-card">
            <div className="ke-mapping-row">
              <label className="ke-field">
                <span>{t('actionType')}</span>
                <select
                  className="ds-control"
                  value={mapping.action_type_id}
                  onChange={(e) => {
                    const next = actions.find((item) => item.id === e.target.value);
                    update(index, {
                      action_type_id: e.target.value,
                      target:
                        next && next.rule_type !== 'object_create'
                          ? { from: 'match' }
                          : undefined,
                      params: {},
                    });
                  }}
                >
                  <option value="">—</option>
                  {objectTypes
                    .filter((ot) => available.some((at) => at.object_type_id === ot.id))
                    .map((ot) => (
                      <optgroup key={ot.id} label={ot.name}>
                        {available
                          .filter((at) => at.object_type_id === ot.id)
                          .map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.display_name}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className="ds-icon-button"
                aria-label={t('delete')}
                onClick={() => onChange(mappings.filter((_, i) => i !== index))}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
            {action ? (
              <div className="ke-mapping-subsection">
                <span className="ke-subtitle">{t('target')}</span>
                {isCreate ? (
                  <p className="ke-hint">{t('noTarget')}</p>
                ) : (
                  <div className="ke-mapping-row">
                    <select
                      className="ds-control"
                      value={mapping.target?.from ?? 'match'}
                      onChange={(e) =>
                        update(index, {
                          target: {
                            from: e.target.value as LinkEndpoint['from'],
                            ...(e.target.value === 'metadata' ? { field: '' } : {}),
                            ...(e.target.value === 'match' ? { key_property: '' } : {}),
                          },
                        })
                      }
                    >
                      <option value="match">{t('fromMatch')}</option>
                      <option value="candidate">{t('fromCandidate')}</option>
                      <option value="metadata">{t('metadataFieldShort')}</option>
                    </select>
                    {mapping.target?.from === 'metadata' ? (
                      <input
                        className="ds-control"
                        aria-label={t('metadataField')}
                        placeholder={t('metadataField')}
                        value={mapping.target.field ?? ''}
                        onChange={(e) =>
                          update(index, { target: { ...mapping.target!, field: e.target.value } })
                        }
                      />
                    ) : null}
                    {mapping.target?.from === 'match' ? (
                      <input
                        className="ds-control"
                        aria-label={t('keyProperty')}
                        placeholder={t('keyProperty')}
                        value={mapping.target.key_property ?? ''}
                        onChange={(e) =>
                          update(index, {
                            target: { ...mapping.target!, key_property: e.target.value },
                          })
                        }
                      />
                    ) : null}
                  </div>
                )}
                <span className="ke-subtitle">{t('params')}</span>
                {Object.entries(mapping.params).map(([name, spec]) => (
                  <div key={name} className="ke-mapping-row">
                    <select
                      className="ds-control"
                      value={name}
                      onChange={(e) => updateParam(index, name, e.target.value, { from: 'text' })}
                    >
                      {names.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ds-control"
                      value={spec.from}
                      onChange={(e) => {
                        const from = e.target.value as PropertyFrom;
                        updateParam(index, name, name, {
                          from,
                          ...(from === 'metadata' ? { field: spec.field ?? '' } : {}),
                        });
                      }}
                    >
                      {PROPERTY_FROMS.map((from) => (
                        <option key={from} value={from}>
                          {fromLabels[from]}
                        </option>
                      ))}
                    </select>
                    {spec.from === 'constant' ? (
                      <input
                        className="ds-control"
                        aria-label={t('constantValue')}
                        placeholder={t('constantValue')}
                        value={String(spec.value ?? '')}
                        onChange={(e) =>
                          updateParam(index, name, name, { ...spec, value: e.target.value })
                        }
                      />
                    ) : null}
                    {spec.from === 'metadata' ? (
                      <input
                        className="ds-control"
                        aria-label={t('metadataField')}
                        placeholder={t('metadataField')}
                        value={spec.field ?? ''}
                        onChange={(e) =>
                          updateParam(index, name, name, { ...spec, field: e.target.value })
                        }
                      />
                    ) : null}
                    <button
                      type="button"
                      className="ds-icon-button"
                      aria-label={t('delete')}
                      onClick={() => {
                        const params = { ...mapping.params };
                        delete params[name];
                        update(index, { params });
                      }}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!nextParam}
                  onClick={() =>
                    nextParam &&
                    update(index, {
                      params: { ...mapping.params, [nextParam]: blankPropertySource() },
                    })
                  }
                >
                  <Plus size={14} aria-hidden />
                  {t('addParam')}
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onChange([...mappings, { action_type_id: '', params: {} }])}
      >
        <Plus size={14} aria-hidden />
        {t('addAction')}
      </button>
    </div>
  );
}
