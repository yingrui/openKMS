import { useState } from 'react';

/**
 * How much of the set is on screen: a page size the reader picks, plus the pages they asked for.
 *
 * The set is the same set either way — this is display, not filtering, which is why it is a separate concern from the
 * conditions and why "load more" can only ever add.
 */
/** How many objects Explore's rail shows: enough to work through, few enough to sit beside the charts. */
export const PREVIEW_ROWS = 20;

export function useRowPaging(initial = 50) {
  const [pageSize, setPageSize] = useState(initial);
  const [extraPages, setExtraPages] = useState(0);

  return {
    pageSize,
    setPageSize,
    rowLimit: pageSize + extraPages * pageSize,
    loadMore: {
      next: () => setExtraPages((pages) => pages + 1),
      reset: () => setExtraPages(0),
    },
  };
}
