/**
 * Table-shaped skeleton: the header band, then rows of the same height as `.ds-table` rows.
 *
 * The column widths are ratios rather than pixels, so the placeholder follows the table it stands in for as the pane
 * resizes — and a reader never sees the layout jump when the real rows arrive.
 */
import { Skeleton } from './Skeleton';

export function TableSkeleton({
  rows = 8,
  columns = [3, 2, 2, 1],
  className,
}: {
  rows?: number;
  /** Relative widths per column, e.g. `[3, 2, 2, 1]` for name / source / table / actions. */
  columns?: number[];
  className?: string;
}) {
  return (
    <div
      className={['ds-table-skeleton', className].filter(Boolean).join(' ')}
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="ds-table-skeleton__head" style={{ gridTemplateColumns: columns.map((c) => `${c}fr`).join(' ') }}>
        {columns.map((_, index) => (
          <Skeleton key={index} width="60%" height={9} />
        ))}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          className="ds-table-skeleton__row"
          style={{ gridTemplateColumns: columns.map((c) => `${c}fr`).join(' ') }}
        >
          {columns.map((_, index) => (
            <Skeleton key={index} width={index === 0 ? '72%' : index === columns.length - 1 ? '40%' : '56%'} height={11} />
          ))}
        </div>
      ))}
    </div>
  );
}
