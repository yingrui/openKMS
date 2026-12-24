import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { ObjectTypeResponse } from '../../data/ontologyApi';
import {
  PROPERTY_FROMS,
  blankPropertySource,
  parseConstantValue,
  propertyFromLabels,
  type ObjectMapping,
  type PropertyFrom,
  type PropertySource,
} from './mappingModel';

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
  const fromLabels = propertyFromLabels(t);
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
                            value: parseConstantValue(e.target.value, propDef?.type),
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
