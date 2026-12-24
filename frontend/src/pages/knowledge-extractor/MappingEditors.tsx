import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import type { OntologyActionTypeResponse } from '../../data/ontologyActionsApi';
import {
  blankEndpoint,
  blankPropertySource,
  type ActionMapping,
  type ExtractionMapping,
  type LinkEndpoint,
  type LinkMapping,
  type ObjectMapping,
  type PropertyFrom,
  type PropertySource,
} from './mappingModel';

const PROPERTY_FROMS: PropertyFrom[] = ['text', 'constant', 'metadata', 'manual'];

function propertySelect(t: (key: string) => string): Record<PropertyFrom, string> {
  return {
    text: t('fromText'),
    constant: t('fromConstant'),
    metadata: t('fromMetadata'),
    manual: t('fromManual'),
  };
}

function parseConstant(raw: string, propType: string | undefined): unknown {
  if ((propType === 'number' || propType === 'integer') && raw.trim() !== '' && !Number.isNaN(Number(raw))) {
    return Number(raw);
  }
  return raw;
}

export function ObjectMappingEditor({
  mappings,
  objectTypes,
  onChange,
}: {
  mappings: ObjectMapping[];
  objectTypes: ObjectTypeResponse[];
  onChange: (next: ObjectMapping[]) => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const fromLabels = propertySelect(t);
  const update = (index: number, patch: Partial<ObjectMapping>) => {
    onChange(mappings.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const updateProperty = (index: number, oldName: string, newName: string, spec: PropertySource) => {
    onChange(
      mappings.map((row, i) => {
        if (i !== index) return row;
        const properties: Record<string, PropertySource> = {};
        for (const [key, value] of Object.entries(row.properties)) {
          if (key === oldName) properties[newName] = spec;
          else properties[key] = value;
        }
        return { ...row, properties };
      }),
    );
  };
  const removeProperty = (index: number, name: string) => {
    onChange(
      mappings.map((row, i) => {
        if (i !== index) return row;
        const properties = { ...row.properties };
        delete properties[name];
        return { ...row, properties };
      }),
    );
  };

  const addMapping = () => {
    onChange([
      ...mappings,
      { object_type_id: '', create: true, properties: {} },
    ]);
  };

  return (
    <div className="ke-mapping-list">
      {mappings.map((mapping, index) => {
        const ot = objectTypes.find((item) => item.id === mapping.object_type_id);
        const props = ot?.properties ?? [];
        const keyProps = ot?.key_properties ?? [];
        const datasetBacked = Boolean(ot?.dataset_id);
        const usedNames = new Set(Object.keys(mapping.properties));
        const nextProp = props.find((p) => !usedNames.has(p.name));
        return (
          <div key={index} className="ke-mapping-card">
            <div className="ke-mapping-row">
              <label className="ke-field">
                <span>{t('objectType')}</span>
                <select
                  className="ds-control"
                  value={mapping.object_type_id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    const nextOt = objectTypes.find((item) => item.id === nextId);
                    update(index, {
                      object_type_id: nextId,
                      create: nextOt?.dataset_id ? false : mapping.create,
                      properties: {},
                    });
                  }}
                >
                  <option value="">—</option>
                  {objectTypes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ke-check">
                <input
                  type="checkbox"
                  className="ds-checkbox"
                  checked={mapping.create && !datasetBacked}
                  disabled={datasetBacked}
                  onChange={(e) => update(index, { create: e.target.checked })}
                />
                {t('allowCreate')}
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
            {datasetBacked ? <p className="ke-hint">{t('datasetBackedNoCreate')}</p> : null}
            {ot ? (
              <p className="ke-hint">
                {keyProps.length > 0
                  ? t('keyPropertiesHint', { keys: keyProps.join(', ') })
                  : t('noKeyHint')}
              </p>
            ) : null}
            <div className="ke-mapping-subsection">
              <span className="ke-subtitle">{t('properties')}</span>
              {Object.entries(mapping.properties).map(([name, spec]) => {
                const propDef = props.find((p) => p.name === name);
                return (
                  <div key={name} className="ke-mapping-row">
                    <select
                      className="ds-control"
                      value={name}
                      onChange={(e) =>
                        updateProperty(index, name, e.target.value, { ...spec, from: 'text' })
                      }
                    >
                      {props.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ds-control"
                      value={spec.from}
                      onChange={(e) => {
                        const from = e.target.value as PropertyFrom;
                        updateProperty(index, name, name, {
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
                          updateProperty(index, name, name, {
                            ...spec,
                            value: parseConstant(e.target.value, propDef?.type),
                          })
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
                          updateProperty(index, name, name, { ...spec, field: e.target.value })
                        }
                      />
                    ) : null}
                    <button
                      type="button"
                      className="ds-icon-button"
                      aria-label={t('delete')}
                      onClick={() => removeProperty(index, name)}
                    >
                      <X size={14} aria-hidden />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!nextProp}
                onClick={() =>
                  nextProp &&
                  update(index, {
                    properties: {
                      ...mapping.properties,
                      [nextProp.name]: blankPropertySource(),
                    },
                  })
                }
              >
                <Plus size={14} aria-hidden />
                {t('addProperty')}
              </button>
            </div>
          </div>
        );
      })}
      <button type="button" className="btn btn-secondary" onClick={addMapping}>
        <Plus size={14} aria-hidden />
        {t('addObject')}
      </button>
    </div>
  );
}

export function LinkMappingEditor({
  mappings,
  linkTypes,
  objectTypes,
  onChange,
}: {
  mappings: LinkMapping[];
  linkTypes: LinkTypeResponse[];
  objectTypes: ObjectTypeResponse[];
  onChange: (next: LinkMapping[]) => void;
}) {
  const { t } = useTranslation('knowledgeExtractor');
  const typeName = (id: string | undefined) =>
    objectTypes.find((item) => item.id === id)?.name ?? id ?? '';
  const update = (index: number, patch: Partial<LinkMapping>) => {
    onChange(mappings.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  const endpointEditor = (
    index: number,
    side: 'source' | 'target',
    endpoint: LinkEndpoint,
    objectTypeName: string,
  ) => (
    <div className="ke-mapping-row">
      <span className="ke-hint">
        {t(side === 'source' ? 'sourceRef' : 'targetRef')} · {objectTypeName}
      </span>
      <select
        className="ds-control"
        value={endpoint.from}
        onChange={(e) =>
          update(index, {
            [side]: {
              from: e.target.value as LinkEndpoint['from'],
              ...(e.target.value === 'metadata' ? { field: endpoint.field ?? '' } : {}),
              ...(e.target.value === 'match' ? { key_property: endpoint.key_property ?? '' } : {}),
            },
          })
        }
      >
        <option value="candidate">{t('fromCandidate')}</option>
        <option value="match">{t('fromMatch')}</option>
        <option value="metadata">{t('metadataFieldShort')}</option>
      </select>
      {endpoint.from === 'metadata' ? (
        <input
          className="ds-control"
          aria-label={t('metadataField')}
          placeholder={t('metadataField')}
          value={endpoint.field ?? ''}
          onChange={(e) => update(index, { [side]: { ...endpoint, field: e.target.value } })}
        />
      ) : null}
      {endpoint.from === 'match' ? (
        <input
          className="ds-control"
          aria-label={t('keyProperty')}
          placeholder={t('keyProperty')}
          value={endpoint.key_property ?? ''}
          onChange={(e) =>
            update(index, { [side]: { ...endpoint, key_property: e.target.value } })
          }
        />
      ) : null}
    </div>
  );
  return (
    <div className="ke-mapping-list">
      {mappings.map((mapping, index) => {
        const lt = linkTypes.find((item) => item.id === mapping.link_type_id);
        return (
          <div key={index} className="ke-mapping-card">
            <div className="ke-mapping-row">
              <label className="ke-field">
                <span>{t('linkType')}</span>
                <select
                  className="ds-control"
                  value={mapping.link_type_id}
                  onChange={(e) =>
                    update(index, {
                      link_type_id: e.target.value,
                      source: blankEndpoint(),
                      target: blankEndpoint(),
                    })
                  }
                >
                  <option value="">—</option>
                  {linkTypes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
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
            {endpointEditor(
              index,
              'source',
              mapping.source,
              typeName(lt?.source_object_type_id),
            )}
            {endpointEditor(
              index,
              'target',
              mapping.target,
              typeName(lt?.target_object_type_id),
            )}
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-secondary"
        onClick={() =>
          onChange([...mappings, { link_type_id: '', source: blankEndpoint(), target: blankEndpoint() }])
        }
      >
        <Plus size={14} aria-hidden />
        {t('addLink')}
      </button>
    </div>
  );
}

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
  const fromLabels = propertySelect(t);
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

export type { ExtractionMapping };
