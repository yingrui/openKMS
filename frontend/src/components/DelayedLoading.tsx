/**
 * The one loading fallback, in the two places a router needs one.
 *
 * Same component, same `Loading` block, same delay logic — they differ only in where the wait lands and how long it
 * stays silent:
 *
 * - **boot** (`.app-loading`): the whole screen, before there is a shell to draw in. It waits 700ms because the static
 *   splash in `index.html` is already on screen — a second spinner underneath it is noise, and the page that mounts
 *   after boot brings its own loader;
 * - **route** (`.app-route-loading`): the content area, under the header, for a lazily-loaded route mid-session. 400ms
 *   because the page's own loader is about to take that same spot — a fallback that flashes for 100ms reads as a jump.
 *
 * Both are the *silent* kind: below the threshold nothing is drawn, above it the wait is worth saying.
 */
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading } from '../styles/design-system/Loading';

const ROUTE_DELAY_MS = 400;
const BOOT_DELAY_MS = 700;

function DelayedLoading({ delayMs, className }: { delayMs: number; className: string }) {
  const { t } = useTranslation('common');
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const handle = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(handle);
  }, [delayMs]);

  if (!visible) return null;
  return (
    <div className={className}>
      <Loading label={t('appLoading')} />
    </div>
  );
}

/** The whole screen, for a boot slow enough to notice. */
export function BootLoading() {
  return <DelayedLoading delayMs={BOOT_DELAY_MS} className="app-loading" />;
}

/** A boundary for one route element: the fallback takes the content area, not the window. */
export function RouteSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<DelayedLoading delayMs={ROUTE_DELAY_MS} className="app-route-loading" />}>
      {children}
    </Suspense>
  );
}
