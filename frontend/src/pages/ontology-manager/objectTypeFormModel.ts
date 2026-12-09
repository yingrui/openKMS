import type { PropertyDef } from '../../data/ontologyApi';
import { isReservedPropertyName } from '../shared/objectTypeIdentity';

/** Keep in sync with backend ONTOLOGY_PROPERTY_TYPES. */
export const PROPERTY_TYPES = ['string', 'number', 'boolean', 'date', 'datetime', 'uuid'] as const;

export type FormProperty = PropertyDef & { enabled?: boolean };

/** Platform identity (`__rid`, legacy `id`) — shared with the Explorer, which shows the value. */
export { SYSTEM_RID_PROPERTY_NAME } from '../shared/objectTypeIdentity';

/** Prefer ColumnMetadata.ontology_type from the API; fallback for older responses. */

export function withoutReservedProperties(properties: FormProperty[]): FormProperty[] {
  return properties.filter((p) => p.name.trim() && !isReservedPropertyName(p.name));
}
export function ontologyTypeFromColumn(col: {
  ontology_type?: string;
  data_type: string;
}): string {
  if (col.ontology_type && (PROPERTY_TYPES as readonly string[]).includes(col.ontology_type)) {
    return col.ontology_type;
  }
  return 'string';
}
export function toPropertyDefs(properties: FormProperty[]): PropertyDef[] {
  return properties
    .filter((p) => p.name.trim() && p.enabled !== false)
    .map((p) => {
      const { enabled, ...rest } = p;
      void enabled;
      return rest as PropertyDef;
    });
}
export function toHandCreatedPropertyDefs(properties: FormProperty[]): PropertyDef[] {
  return toPropertyDefs(withoutReservedProperties(properties));
}

/** Add or remove a column from the object's key — a table can be unique on a tuple. */
export function toggleKeyProperty(keyProperties: string[], name: string): string[] {
  return keyProperties.includes(name)
    ? keyProperties.filter((k) => k !== name)
    : [...keyProperties, name];
}
