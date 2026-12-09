import { useMemo, useState } from 'react';
import type { ActionApplicability } from '../../data/ontologyActionsApi';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import { referenceColumns } from './referenceColumns';
import { useInlineActions } from './useInlineActions';
import { useLinkedColumnLabels } from './useLinkedColumnLabels';

/**
 * What the results table needs beyond the rows: which cells an action edits, and what an id column points at.
 *
 * Both are answers to "what can happen in this table", and both are derived from the same two inputs (the applicable
 * actions, the ontology's links), so they are derived together rather than in the page body.
 */
export function useTableActions({
  actions,
  typeId,
  links,
  typeById,
  columns,
  rows,
}: {
  actions: ActionApplicability[];
  typeId: string;
  links: LinkTypeResponse[];
  typeById: Record<string, ObjectTypeResponse>;
  columns: string[];
  rows: { data?: Record<string, unknown> | null }[];
}) {
  /* Which id columns the reader wants as stored: resolving a link is a default, not a law. */
  const [rawColumns, setRawColumns] = useState<Set<string>>(new Set());
  const toggleRawColumn = (column: string) =>
    setRawColumns((current) => {
      const next = new Set(current);
      if (next.has(column)) next.delete(column);
      else next.add(column);
      return next;
    });

  /* Why a column reads the way it does: the link that carries it, and the property shown from the other side. */
  const columnDetails = useMemo(() => {
    const out: Record<string, string> = {};
    /* The columns that hold another object's key — many-to-many links excluded (see `referenceColumns`). */
    const reference = referenceColumns(links, typeId);
    for (const link of links) {
      const column = link.source_key_property;
      if (!column || !reference.has(column)) continue;
      const target = typeById[link.target_object_type_id];
      if (!target) continue;
      const label = target.display_property ?? (target.key_properties ?? ['id'])[0];
      out[column] = `→ ${target.name} · ${label}`;
    }
    return out;
  }, [links, typeById, typeId]);

  /**
   * A reference column is *named* after what it shows: `distributor_id` displays distributor names, so its header says
   * so. A header that names the storage while the cells name the object is the kind of small lie that makes a table
   * unreadable — and turning resolution off restores the stored name, because that is what is then on screen.
   */
  const columnHeaders = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [column, detail] of Object.entries(columnDetails)) {
      if (rawColumns.has(column)) continue;
      out[column] = detail.replace(/^→ /, '');
    }
    return out;
  }, [columnDetails, rawColumns]);

  const inlineActions = useInlineActions(actions);
  const columnLabels = useLinkedColumnLabels({
    typeId,
    links,
    typeById,
    columns,
    rows,
    rawColumns,
  });
  return {
    inlineActions,
    columnLabels,
    columnDetails,
    columnHeaders,
    rawColumns,
    toggleRawColumn,
  };
}
