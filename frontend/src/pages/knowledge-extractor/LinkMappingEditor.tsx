import { useTranslation } from 'react-i18next';
import { Plus, X } from 'lucide-react';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import {
  blankEndpoint,
  type LinkEndpoint,
  type LinkMapping,
} from './mappingModel';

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
