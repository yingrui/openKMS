import { useMemo } from 'react';
import type { LinkTypeResponse } from '../../data/ontologyApi';

/**
 * The columns that hold another object's key.
 *
 * One fact, two consequences: the table shows what the link points at (a name, not a uuid), and the chart list does not
 * offer the stored id — charting a reference means charting the object it refers to, which is `@link/property`.
 */
export function useResolvedColumns(links: LinkTypeResponse[], typeId: string): Set<string> {
  return useMemo(
    () =>
      new Set(
        links
          .filter((link) => link.source_object_type_id === typeId && link.source_key_property)
          .map((link) => link.source_key_property as string)
      ),
    [links, typeId]
  );
}
