import { useEffect, useRef, useState } from 'react';
import { searchObjects, type ObjectSearchTypeResult } from '../../data/ontologyApi';

/** Two Latin characters: one letter matches half the ontology, and the type cards already answer it. */
const MIN_LENGTH = 2;
/** One Chinese character: 党, 省, 市 are whole words, not prefixes. */
const CJK = /[\u3400-\u4dbf\u4e00-\u9fff]/;
const DEBOUNCE_MS = 250;

/** How short a query may be before the graph is asked. Callers gate on the same rule, so nothing disagrees. */
export function minQueryLength(text: string): number {
  return CJK.test(text) ? 1 : MIN_LENGTH;
}

export function isSearchableQuery(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= minQueryLength(trimmed);
}

/**
 * Objects matching what was typed, across the types in scope.
 *
 * Debounced, because this is the one search on the page that asks the graph rather than the loaded type list: every
 * keystroke would be a round trip over every indexable type. Below two characters it does not run at all — the type
 * cards above already narrow on one letter — and what it last returned is not shown for a shorter query.
 */
export function useObjectSearch(query: string, typeIds: string[]) {
  const [items, setItems] = useState<ObjectSearchTypeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const text = query.trim();
  const active = isSearchableQuery(text);
  const scopeKey = typeIds.join(',');

  useEffect(() => {
    if (!active) return;
    const id = request.current + 1;
    request.current = id;
    const timer = setTimeout(() => {
      setLoading(true);
      void searchObjects({ q: text, typeIds })
        .then((rows) => {
          /* A slower answer must not overwrite a newer one — the reader types faster than the graph answers. */
          if (request.current === id) setItems(rows);
        })
        .catch(() => {
          if (request.current === id) setItems([]);
        })
        .finally(() => {
          if (request.current === id) setLoading(false);
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `scopeKey` stands in for the array: a fresh array identity every render would restart the debounce.
  }, [active, text, scopeKey, typeIds]);

  return { items: active ? items : [], loading: active && loading };
}
