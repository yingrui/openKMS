import { useMemo } from 'react';
import type { LinkTypeResponse } from '../../data/ontologyApi';
import { referenceColumns } from './referenceColumns';

/** `referenceColumns` as hook state: which columns hold another object's key, for this type. */
export function useResolvedColumns(links: LinkTypeResponse[], typeId: string): Set<string> {
  return useMemo(() => referenceColumns(links, typeId), [links, typeId]);
}
