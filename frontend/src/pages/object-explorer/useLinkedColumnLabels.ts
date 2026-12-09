import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchObjectInstances } from '../../data/ontologyApi';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import { referenceColumns } from './referenceColumns';

/**
 * A column that holds another object's id shows that object's name.
 *
 * `distributor_id` is a uuid: it identifies a row and tells a reader nothing. The link that produced it is known
 * (`lineOfDistributor`), and so is the target's display property, so the table can show 兰州嘉禾环境科技 instead — with
 * the id still available in the cell's tooltip.
 *
 * Resolved by asking for the target objects whose key is in the page's ids (`key:in:…`), one request per link, and
 * only for the columns actually on screen.
 */
export function useLinkedColumnLabels({
  typeId,
  links,
  typeById,
  columns,
  rows,
  rawColumns,
}: {
  typeId: string;
  links: LinkTypeResponse[];
  typeById: Record<string, ObjectTypeResponse>;
  columns: string[];
  rows: { data?: Record<string, unknown> | null }[];
  /** Columns the reader asked to see raw — the id, not the object it points at. */
  rawColumns?: Set<string>;
}): Record<string, Record<string, string>> {
  const [labels, setLabels] = useState<Record<string, Record<string, string>>>({});

  /* The links that go from this type to another, keyed by the foreign-key property they carry. `referenceColumns`
     leaves many-to-many links out: their "source key" is the junction's foreign key to *this* type's identity, so an
     `id` column was being resolved against the far side (`id IN (product ids)` on Disease) — which answers nothing,
     which the effect below then asked again, forever. */
  const byColumn = useMemo(() => {
    const out: Record<string, { targetId: string; key: string; display: string }> = {};
    const reference = referenceColumns(links, typeId);
    for (const link of links) {
      if (!link.source_key_property || !reference.has(link.source_key_property)) continue;
      if (!columns.includes(link.source_key_property)) continue;
      if (rawColumns?.has(link.source_key_property)) continue;
      const target = typeById[link.target_object_type_id];
      if (!target) continue;
      out[link.source_key_property] = {
        targetId: target.id,
        key: (target.key_properties ?? ['id'])[0] ?? 'id',
        display: target.display_property ?? (target.key_properties ?? ['id'])[0] ?? 'id',
      };
    }
    return out;
  }, [columns, links, rawColumns, typeById, typeId]);

  /* Ids already asked for. A lookup that answered nothing would otherwise be retried on every render: "unknown" was
     recomputed from the label map, which stays empty for an id the other side does not have. */
  const attempted = useRef<Map<string, Set<string>>>(new Map());
  useEffect(() => {
    attempted.current = new Map();
  }, [typeId]);

  useEffect(() => {
    const wanted: [string, { targetId: string; key: string; display: string }, string[]][] = [];
    for (const [column, spec] of Object.entries(byColumn)) {
      const tried = attempted.current.get(column) ?? new Set<string>();
      const known = labels[column] ?? {};
      const ids = [
        ...new Set(rows.map((row) => row.data?.[column]).filter(Boolean).map(String)),
      ].filter((id) => known[id] === undefined && !tried.has(id));
      if (ids.length === 0) continue;
      ids.forEach((id) => tried.add(id));
      attempted.current.set(column, tried);
      wanted.push([column, spec, ids]);
    }
    if (wanted.length === 0) return;
    let cancelled = false;
    void Promise.all(
      wanted.map(async ([column, spec, values]) => {
        if (values.length === 0) return null;
        const res = await fetchObjectInstances(spec.targetId, {
          filters: [`${spec.key}:in:${values.join(',')}`],
          limit: 500,
        });
        const map: Record<string, string> = {};
        for (const item of res.items) {
          const key = item.data?.[spec.key];
          if (key === undefined || key === null) continue;
          map[String(key)] = String(item.data?.[spec.display] ?? key);
        }
        return [column, map] as const;
      })
    )
      .then((entries) => {
        if (cancelled) return;
        setLabels((current) => {
          const next = { ...current };
          for (const entry of entries) {
            if (!entry) continue;
            next[entry[0]] = { ...(current[entry[0]] ?? {}), ...entry[1] };
          }
          return next;
        });
      })
      .catch(() => {
        /* A label that cannot be resolved is not a reason to hide the row: the id is still shown. */
      });
    return () => {
      cancelled = true;
    };
  }, [byColumn, labels, rows]);

  return labels;
}
