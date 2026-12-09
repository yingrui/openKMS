/**
 * The loading state: one spinner, one label, in one of three shapes.
 *
 * Every page used to spell this out itself — a `ds-loading` div, a `Loader2`, a label — and the details drifted: some
 * centred a 32px icon, some put an 18px icon beside the text, some dropped the icon. One component, three shapes:
 *
 * - `page`: the whole page is waiting — pinned to the content viewport, so it sits in the same place on every page;
 * - default: centred in the box it fills (a panel, a tab, a dialog body);
 * - `inline`: a small icon and its label on one line;
 * - no `label`: the icon alone, for a block with no placeholder text of its own.
 */
import { Loader2 } from 'lucide-react';

export function Loading({
  label,
  className,
  inline = false,
  page = false,
  size,
}: {
  label?: string;
  className?: string;
  /** A single line — an icon and its label — instead of a centred block. */
  inline?: boolean;
  /** The whole page is waiting: pin the block to the content viewport instead of placing it in the flow. */
  page?: boolean;
  /** Override the icon size (32 for a block, 18 inline). */
  size?: number;
}) {
  const iconSize = size ?? (inline ? 18 : 32);
  const classes = ['ds-loading', inline ? 'ds-loading--inline' : '', page ? 'ds-loading--page' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} role="status" aria-live="polite">
      <Loader2 className="ds-loading__spinner" size={iconSize} aria-hidden />
      {label ? <p>{label}</p> : null}
    </div>
  );
}
