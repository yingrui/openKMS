/**
 * A placeholder for content that is on its way: a shape the reader can already recognise.
 *
 * A spinner says "wait"; a skeleton says "this is a table with eight rows and four columns, and it is arriving". For a
 * list the second answer is better, because the page stops moving when the data lands — the rows simply fill in.
 */
export function Skeleton({
  width,
  height = 12,
  radius = 'var(--radius-sm)',
}: {
  width?: number | string;
  height?: number | string;
  radius?: string;
}) {
  return (
    <span
      className="ds-skeleton"
      style={{ width: width ?? '100%', height, borderRadius: radius }}
      aria-hidden
    />
  );
}
