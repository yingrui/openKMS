/**
 * How the charts on a board are drawn — the parts that are not a component.
 *
 * They live here because they are read by three shapes (bars, line, cross-tab) and because the board that draws them is
 * at its size ratchet: a file that is mostly rules should not also be the place those rules are spelled out.
 */
import { formatMeasure } from './objectSetChartsModel';

/** Charts do not animate: recharts replays the entry animation whenever the plotted data is a new array, and the board
 *  re-renders for reasons unrelated to the numbers (a row ticked, the rail opened, an outcome). The bars redraw and the
 *  value labels fade in again — read as the numbers blinking. */
export const NO_ANIMATION = { isAnimationActive: false } as const;

/** One height for every plot: a row of charts is read as a row, so it is drawn as one. */
export const PLOT_HEIGHT = 180;

/** `1.4万` and what it counts, in the same wording at every tooltip. */
export const countTooltip = (value: unknown, label?: string | null): [string, string | undefined] => [
  formatMeasure(Number(value)),
  label ?? undefined,
];

/* `--color-accent-subtle` is #f0fdfa — a bar in it is invisible on a card. `accent-muted` reads as a bar while
   still saying "not chosen". */
export function fillFor(selected: boolean): string {
  return selected ? 'var(--color-accent)' : 'var(--color-accent-muted)';
}

/** recharts hands the row datum and the mouse event back; the datum carries the bar's own handler. */
export function pickFromDatum(entry: unknown, event?: { metaKey?: boolean; ctrlKey?: boolean }): void {
  const raw = entry as { payload?: { pick?: (extend?: boolean) => void } };
  raw?.payload?.pick?.(Boolean(event?.metaKey || event?.ctrlKey));
}
