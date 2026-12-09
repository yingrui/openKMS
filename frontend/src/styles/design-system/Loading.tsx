/**
 * The loading state: one spinner, one label, in one of three shapes.
 *
 * - `page`: the whole page is waiting — pinned to the content viewport, so it sits in the same place on every page;
 * - default: centred in the box it fills (a panel, a tab, a dialog body);
 * - `inline`: a small spinner and its label on one line;
 * - no `label`: the spinner alone, for a block with no placeholder text of its own.
 *
 * The spinner itself is `Spinner`: one ring, drawn in CSS, the same object at 12px and at 32px.
 */
import { Spinner } from './Spinner';

export function Loading({
  label,
  className,
  inline = false,
  page = false,
  size,
}: {
  label?: string;
  className?: string;
  /** A single line — a spinner and its label — instead of a centred block. */
  inline?: boolean;
  /** The whole page is waiting: pin the block to the content viewport instead of placing it in the flow. */
  page?: boolean;
  /** Override the spinner size (32 for a block, 18 inline). */
  size?: number;
}) {
  const spinnerSize = size ?? (inline ? 18 : 32);
  const classes = ['ds-loading', inline ? 'ds-loading--inline' : '', page ? 'ds-loading--page' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} role="status" aria-live="polite">
      <Spinner size={spinnerSize} />
      {label ? <p>{label}</p> : null}
    </div>
  );
}
