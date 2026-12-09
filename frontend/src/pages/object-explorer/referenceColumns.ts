import type { LinkTypeResponse } from '../../data/ontologyApi';

/**
 * The columns on this type that hold **another object's** key.
 *
 * One fact, two consequences: the table shows what the link points at instead of a uuid, and the chart list does not
 * offer the stored id (charting a reference means charting the object it refers to — `@link/property`).
 *
 * A many-to-many link is not one of these. Its `source_key_property` is the *junction table's* foreign key to this type's
 * own identity, so the "column" it names is the object's key, not a reference to something else — treating it as a
 * reference hid InsuranceProduct's `id` from its charts the moment the links finished loading (four cards on the first
 * paint, three a moment later), and titled the `id` column in the results table as if it held disease names.
 */
export function referenceColumns(links: LinkTypeResponse[], typeId: string): Set<string> {
  return new Set(
    links
      .filter(
        (link) =>
          link.source_object_type_id === typeId &&
          link.source_key_property &&
          link.cardinality !== 'many-to-many'
      )
      .map((link) => link.source_key_property as string)
  );
}
