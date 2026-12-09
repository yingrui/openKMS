/**
 * The one spinner: a ring that turns, drawn in CSS rather than shipped as an icon.
 *
 * It used to be `<Loader2 className="ds-loading__spinner" size={…}>` — a lucide glyph in the same grey as body text. The
 * ring carries the accent colour, so a wait reads as this product's wait, and it scales to any size without a second
 * SVG: the stroke is a percentage of the diameter, so 12px and 32px look like the same object.
 */
export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <span
      className={['ds-loading__spinner', className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
      aria-hidden
    />
  );
}
