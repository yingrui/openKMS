/**
 * How the charts on a board are drawn — the parts that are not a component.
 *
 * They live here because they are read by three shapes (bars, line, cross-tab) and because the board that draws them is
 * at its size ratchet: a file that is mostly rules should not also be the place those rules are spelled out.
 */
import { formatMeasure } from './objectSetChartsModel';

/**
 * Charts do not animate.
 *
 * recharts feeds the entrance animation its **own** rectangle array, recomputed on every render, so it replays whenever
 * the card re-renders — and while animating it hides the value labels (`showLabels: !isAnimating`), which is what made
 * the numbers vanish and come back. Measured: ticking one row in the preview made the labels go 2 → 0 → 2 without a
 * single refetch, even with the plotted array memoised. Keeping the animation therefore needs the card to be re-mounted
 * only when its numbers change; until then, a chart is a reading, not a performance.
 */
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

