import { useState } from 'react';
import { layoutColumnLayout, moveColumn } from './columnLayout';

/**
 * The table's own drawing state: how wide each column is, how many stay pinned, and the order they were dragged into.
 *
 * Seeded from a saved layout (a type's default, or an exploration's), edited in place while the reader works. Saving a
 * layout captures it; the address still carries only *which* columns, because that is what the exploration is.
 */
export function useColumnLayoutState() {
  const [state, setState] = useState<{
    widths: Record<string, number>;
    frozen: number;
    wrap: boolean;
  }>({ widths: {}, frozen: 0, wrap: false });

  return {
    widths: state.widths,
    frozen: state.frozen,
    /** Text wraps instead of being cut with an ellipsis: a long value read in full, at the cost of taller rows. */
    wrap: state.wrap,
    setWrap: (wrap: boolean) => setState((current) => ({ ...current, wrap })),
    seed: (layout: Record<string, unknown> | undefined) =>
      setState((current) => ({ ...current, ...layoutColumnLayout(layout) })),
    resize: (name: string, width: number) =>
      setState((current) => {
        const widths = { ...current.widths };
        /* Resetting deletes the entry rather than storing the default: a stored default would pin the width to
           today's value and never follow a change to it. */
        if (width > 0) widths[name] = width;
        else delete widths[name];
        return { ...current, widths };
      }),
    freeze: (count: number) => setState((current) => ({ ...current, frozen: count })),
    move: (columns: string[], from: number, to: number) => moveColumn(columns, from, to),
  };
}
