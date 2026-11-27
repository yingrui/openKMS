import { useCallback, useEffect, useState } from 'react';
import {
  fetchObject,
  fetchObjectLinks,
  fetchObjectType,
  type ObjectInstanceResponse,
  type ObjectLinkGroup,
  type ObjectTypeResponse,
} from '../../data/ontologyApi';

export interface ObjectViewState {
  typeId: string;
  objectId: string;
}

/** `o=<typeId>:<objectId>` — the object a reader opened, addressable like everything else on the page. */
export function parseObjectRef(value: string | null): ObjectViewState | null {
  if (!value) return null;
  const at = value.indexOf(':');
  if (at <= 0) return null;
  return { typeId: value.slice(0, at), objectId: value.slice(at + 1) };
}

export function formatObjectRef(state: ObjectViewState): string {
  return `${state.typeId}:${state.objectId}`;
}

/**
 * One object, read on its own: its properties and what it is attached to.
 *
 * The exploration answers questions about a set; this answers "what is this thing", which is the other half of looking
 * at objects. It walks links in place — clicking a neighbour reads that object instead — which is how an ontology is
 * read in practice.
 */
export function useObjectView(target: ObjectViewState | null) {
  const [object, setObject] = useState<ObjectInstanceResponse | null>(null);
  const [type, setType] = useState<ObjectTypeResponse | null>(null);
  const [links, setLinks] = useState<ObjectLinkGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeId = target?.typeId ?? '';
  const objectId = target?.objectId ?? '';

  const load = useCallback(async () => {
    if (!typeId || !objectId) {
      setObject(null);
      setType(null);
      setLinks([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [row, objectType, linkGroups] = await Promise.all([
        fetchObject(typeId, objectId),
        fetchObjectType(typeId),
        fetchObjectLinks(typeId, objectId, { perLink: 8 }).catch(() => ({ items: [] })),
      ]);
      setObject(row);
      setType(objectType);
      setLinks(linkGroups.items);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'failed');
    } finally {
      setLoading(false);
    }
  }, [objectId, typeId]);

  useEffect(() => {
    void load();
  }, [load]);

  return {
    object,
    type,
    links,
    loading,
    error,
  };
}
