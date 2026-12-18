import { useTranslation } from 'react-i18next';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useApiHealth } from '../data/apiHealth';
import './ServiceUnavailablePage.scss';

/**
 * The page for "we cannot ask": the service is down or being maintained.
 *
 * A session probe that fails with a 5xx used to read as "not signed in", so a dead database showed
 * the login page with a Log in button — an invitation to sign in to something that is not there.
 * This replaces that: full page, no sign-in, one retry.
 */
export function ServiceUnavailablePage({ onRetry, retrying }: { onRetry: () => void; retrying?: boolean }) {
  const { t } = useTranslation('common');
  const health = useApiHealth();

  return (
    <div className="service-down" role="alert">
      <div className="service-down__icon" aria-hidden>
        <CloudOff size={40} strokeWidth={1.5} />
      </div>
      <h1 className="service-down__title">{t('errors.serviceDownTitle')}</h1>
      <p className="service-down__text">
        {health.status
          ? t('errors.unreachableHttp', { status: health.status })
          : t('errors.unreachableNetwork')}
      </p>
      <button type="button" className="btn btn-primary service-down__retry" onClick={onRetry} disabled={retrying}>
        <RefreshCw size={16} aria-hidden />
        {retrying ? t('errors.retrying') : t('errors.tryAgain')}
      </button>
      {import.meta.env.DEV && (
        <code className="service-down__hint">{t('errors.unreachableDevHint')}</code>
      )}
    </div>
  );
}
