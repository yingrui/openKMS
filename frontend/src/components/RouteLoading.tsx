/**
 * The wait for a lazily-loaded route.
 *
 * Its own chunk usually arrives in well under a blink, and the page it belongs to paints its own loader the moment it
 * mounts — in the content area, under the page title. A fallback that appears for 200 ms lands *higher* than that loader
 * (there is no page header yet), so the reader sees the spinner jump down a moment later. It waits instead, and only
 * speaks when the chunk is genuinely slow.
 */
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading } from '../styles/design-system/Loading';

/** Long enough that a normal chunk load shows nothing at all. */
const ROUTE_SPINNER_DELAY_MS = 400;

export function RouteLoading() {
  const { t } = useTranslation('common');
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const handle = window.setTimeout(() => setVisible(true), ROUTE_SPINNER_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, []);

  if (!visible) return null;
  return (
    <div className="app-route-loading">
      <Loading label={t('appLoading')} />
    </div>
  );
}

/** A boundary for one route element: the fallback takes the content area, not the window. */
export function RouteSuspense({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteLoading />}>{children}</Suspense>;
}
