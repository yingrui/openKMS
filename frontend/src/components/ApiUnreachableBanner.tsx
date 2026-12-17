import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { config } from '../config';
import {
  apiHealth,
  reportApiNetworkError,
  reportApiResponse,
  subscribeApiHealth,
  type ApiHealth,
} from '../data/apiHealth';
import './ApiUnreachableBanner.scss';

/**
 * One signal for "the API is not answering", shown wherever the reader is.
 *
 * A page that fails to load its list shows an empty state — which on its own reads as "there is
 * nothing here". That was the whole of the error handling before: a toast that faded, and an empty
 * list under it. This banner is the honest half: the service could not be reached, so nothing on
 * screen is a statement about the data. Any response that gets through (this tab or another) clears
 * it, because the condition is a fact about the server, not about the request that noticed.
 */
export function ApiUnreachableBanner() {
  const { t } = useTranslation('common');
  const [health, setHealth] = useState<ApiHealth>(apiHealth);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => subscribeApiHealth(setHealth), []);

  const retry = useCallback(async () => {
    setRetrying(true);
    try {
      /* The public system endpoint: no session needed, so a retry still means something on the login
         page — which is exactly where an unreachable server is likely to be met first. */
      const res = await fetch(`${config.apiUrl}/api/public/system`, { credentials: 'include' });
      reportApiResponse(res.status);
    } catch {
      reportApiNetworkError();
    } finally {
      setRetrying(false);
    }
  }, []);

  if (health.reachable) return null;

  return (
    <div className="api-unreachable" role="alert">
      <div className="api-unreachable__text">
        <strong>{t('errors.unreachableTitle')}</strong>{' '}
        <span>
          {health.status
            ? t('errors.unreachableHttp', { status: health.status })
            : t('errors.unreachableNetwork')}
        </span>
      </div>
      {import.meta.env.DEV && (
        <code className="api-unreachable__hint">{t('errors.unreachableDevHint')}</code>
      )}
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        onClick={() => void retry()}
        disabled={retrying}
      >
        <RefreshCw size={14} aria-hidden />
        {retrying ? t('errors.retrying') : t('errors.tryAgain')}
      </button>
    </div>
  );
}
