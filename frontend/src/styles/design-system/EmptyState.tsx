import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudOff } from 'lucide-react';
import { useApiHealth } from '../../data/apiHealth';

export type EmptyStateProps = {
  icon?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Larger padding for full-page empty (vs in-table empty). */
  variant?: 'panel' | 'page';
};

/**
 * Shared empty / zero-results panel. Prefer over per-page *-empty markup.
 *
 * When the API is not answering, this is not an empty list — it is an unknown one. Thirty-odd pages
 * render `EmptyState` on `items.length === 0` after a failed load, so "no datasets yet" with a
 * "create dataset" button appeared under a dead database. The state of the service is known
 * centrally (`data/apiHealth`), so the honest copy is decided here, once, and every caller benefits
 * without having to thread an error flag through its own render.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  variant = 'panel',
}: EmptyStateProps) {
  const { t } = useTranslation('common');
  const health = useApiHealth();
  const unreachable = !health.reachable;

  const classes = [
    'ds-empty-state',
    variant === 'page' ? 'ds-empty-state--page' : '',
    unreachable ? 'ds-empty-state--unreachable' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (unreachable) {
    return (
      <div className={classes} role="status">
        <div className="ds-empty-state__icon">
          <CloudOff size={32} aria-hidden />
        </div>
        <h2 className="ds-empty-state__title">{t('errors.unreachableTitle')}</h2>
        <p className="ds-empty-state__description">
          {health.status
            ? t('errors.unreachableHttp', { status: health.status })
            : t('errors.unreachableNetwork')}
        </p>
      </div>
    );
  }

  return (
    <div className={classes}>
      {icon != null ? <div className="ds-empty-state__icon">{icon}</div> : null}
      {title != null ? <h2 className="ds-empty-state__title">{title}</h2> : null}
      {description != null ? <p className="ds-empty-state__description">{description}</p> : null}
      {action != null ? <div className="ds-empty-state__action">{action}</div> : null}
    </div>
  );
}
