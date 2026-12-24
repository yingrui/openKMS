/** Types and small helpers for the extraction mapping structure. */

export type PropertyFrom = 'text' | 'constant' | 'metadata' | 'manual';
export type LinkEndpointFrom = 'candidate' | 'match' | 'metadata';

export interface PropertySource {
  from: PropertyFrom;
  value?: unknown;
  field?: string;
}

export interface ObjectMapping {
  object_type_id: string;
  create: boolean;
  properties: Record<string, PropertySource>;
}

export interface LinkEndpoint {
  from: LinkEndpointFrom;
  field?: string;
  key_property?: string;
}

export interface LinkMapping {
  link_type_id: string;
  source: LinkEndpoint;
  target: LinkEndpoint;
}

export interface ActionMapping {
  action_type_id: string;
  target?: LinkEndpoint;
  params: Record<string, PropertySource>;
}

export interface ExtractionMapping {
  objects: ObjectMapping[];
  links: LinkMapping[];
  actions: ActionMapping[];
}

export function parseMapping(raw: Record<string, unknown> | undefined): ExtractionMapping {
  const value = raw as Partial<ExtractionMapping> | undefined;
  return {
    objects: Array.isArray(value?.objects) ? value.objects : [],
    links: Array.isArray(value?.links) ? value.links : [],
    actions: Array.isArray(value?.actions) ? value.actions : [],
  };
}

export function toMappingPayload(mapping: ExtractionMapping): Record<string, unknown> {
  return {
    objects: mapping.objects,
    links: mapping.links,
    actions: mapping.actions,
  };
}

export function blankPropertySource(): PropertySource {
  return { from: 'text' };
}

export function blankEndpoint(): LinkEndpoint {
  return { from: 'candidate' };
}

export const PROPERTY_FROMS: PropertyFrom[] = ['text', 'constant', 'metadata', 'manual'];

export function propertyFromLabels(t: (key: string) => string): Record<PropertyFrom, string> {
  return {
    text: t('fromText'),
    constant: t('fromConstant'),
    metadata: t('fromMetadata'),
    manual: t('fromManual'),
  };
}

export function parseConstantValue(raw: string, propType: string | undefined): unknown {
  if ((propType === 'number' || propType === 'integer') && raw.trim() !== '' && !Number.isNaN(Number(raw))) {
    return Number(raw);
  }
  return raw;
}
