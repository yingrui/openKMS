/**
 * Cards-shaped skeleton, for a list that reads as cards rather than rows.
 *
 * Same reasoning as `TableSkeleton`: the placeholder keeps the page's geometry, so the reader recognises what is coming
 * and nothing moves when it arrives.
 */
import { Skeleton } from './Skeleton';

export function CardGridSkeleton({
  cards = 6,
  className,
}: {
  cards?: number;
  className?: string;
}) {
  return (
    <div
      className={['ds-card-grid-skeleton', className].filter(Boolean).join(' ')}
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      {Array.from({ length: cards }, (_, index) => (
        <div key={index} className="ds-card-skeleton">
          <Skeleton width={44} height={44} radius="var(--radius-md)" />
          <Skeleton width="55%" height={13} />
          <Skeleton width="92%" height={10} />
          <Skeleton width="70%" height={10} />
        </div>
      ))}
    </div>
  );
}
