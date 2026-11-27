/**
 * How the Results table is drawn: which columns, how wide, and how many stay pinned while the rest scroll.
 *
 * Widths and the frozen count are not part of the address. `cols` says *what* the table shows — an exploration is that
 * fact. How wide a column is drawn is a preference about a screen, so it lives in the layout that a type opens with.
 */
export const DEFAULT_COLUMN_WIDTH = 180;
export const MIN_COLUMN_WIDTH = 80;
export const MAX_COLUMN_WIDTH = 640;
/** The selection box, which is pinned with the first frozen column rather than after it. */
export const SELECT_COLUMN_WIDTH = 44;

export type ColumnWidths = Record<string, number>;

export function columnWidth(widths: ColumnWidths, name: string): number {
  const width = widths[name];
  return typeof width === 'number' && width >= MIN_COLUMN_WIDTH ? width : DEFAULT_COLUMN_WIDTH;
}

export function clampWidth(width: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));
}

/** Where a pinned column starts, measured from the left edge of the table. */
export function frozenOffset(widths: ColumnWidths, names: string[], index: number): number {
  const before = names.slice(0, index).reduce((sum, name) => sum + columnWidth(widths, name), 0);
  return SELECT_COLUMN_WIDTH + before;
}

/** Moving a column is a splice, not a swap: dropping `from` onto `to` shifts everything between them by one. */
export function moveColumn(columns: string[], from: number, to: number): string[] {
  if (from === to || from < 0 || to < 0 || from >= columns.length || to >= columns.length) return columns;
  const next = [...columns];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Read from a saved layout: widths per column, and how many columns were pinned. */
export function layoutColumnLayout(layout: Record<string, unknown> | undefined): {
  widths: ColumnWidths;
  frozen: number;
  wrap: boolean;
} {
  const raw = layout?.widths;
  const widths: ColumnWidths = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [name, width] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof width === 'number' && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH) {
        widths[name] = width;
      }
    }
  }
  const frozen = typeof layout?.frozen === 'number' ? layout.frozen : 0;
  const wrap = layout?.wrap === true;
  return { widths, frozen, wrap };
}
