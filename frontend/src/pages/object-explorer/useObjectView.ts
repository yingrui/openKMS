import { useCallback, useEffect, useState } from 'react';
import {
  fetchObjectActionLogs,
  type ObjectActionLogEntry,
} from '../../data/ontologyApi';
import {
  fetchApplicableActions,
  type ActionApplicability,
} from '../../data/ontologyActionsApi';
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
export function useObjectView(
  target: ObjectViewState | null,
  navigate: (next: ObjectViewState) => void
) {
  const [object, setObject] = useState<ObjectInstanceResponse | null>(null);
  const [type, setType] = useState<ObjectTypeResponse | null>(null);
  const [links, setLinks] = useState<ObjectLinkGroup[]>([]);
  const [actions, setActions] = useState<ActionApplicability[]>([]);
  const [history, setHistory] = useState<ObjectActionLogEntry[]>([]);
  /* The object an action was chosen on, when it came from this panel rather than the exploration's selection. */
  const [actionTarget, setActionTarget] = useState<string | null>(null);
  /* The objects walked through to reach this one. Opening from a row starts a trail; following a link extends it. */
  const [trail, setTrail] = useState<ObjectViewState[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typeId = target?.typeId ?? '';
  const objectId = target?.objectId ?? '';

  const load = useCallback(async () => {
    if (!typeId || !objectId) {
      setObject(null);
      setType(null);
      setLinks([]);
      setActions([]);
      setHistory([]);
      setActionTarget(null);
      setTrail([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [row, objectType, linkGroups, applicable, log] = await Promise.all([
        fetchObject(typeId, objectId),
        fetchObjectType(typeId),
        fetchObjectLinks(typeId, objectId, { perLink: 8 }).catch(() => ({ items: [] })),
        /* The same question the menu asks of a selection, asked of one object: which actions apply to *this* one. */
        fetchApplicableActions({ object_type_id: typeId, conditions: [], object_ids: [objectId] }).catch(
          () => []
        ),
        fetchObjectActionLogs(typeId, objectId).catch(() => []),
      ]);
      setHistory(log);
      setObject(row);
      setType(objectType);
      setLinks(linkGroups.items);
      /* A once-only action is not about this object, so it does not belong on it. */
      setActions(applicable.filter((item) => item.per_object && item.selected_eligible > 0));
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
    /** Open an object: from a row (a new trail) or by following a link (the one being left is remembered). */
    open: (next: ObjectViewState, from: 'row' | 'link' = 'row') => {
      setTrail((current) => (from === 'link' && target ? [...current, target] : from === 'row' ? [] : current));
      navigate(next);
    },
    /** Step back to the object this one was reached from. */
    back: () => {
      setTrail((current) => {
        const previous = current[current.length - 1];
        if (previous) navigate(previous);
        return current.slice(0, -1);
      });
    },
    trail,
    object,
    type,
    links,
    actions,
    history,
    actionTarget,
    setActionTarget,
    loading,
    error,
  };
}
