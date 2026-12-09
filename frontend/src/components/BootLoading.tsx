/**
 * The boot state: the app shell has not resolved yet, so this is the whole screen.
 *
 * Two things make it behave like the page loaders instead of a second kind of spinner:
 *
 * - it renders the same `Loading` block every page renders, so a 280 ms boot and a 2 s one look like the same wait;
 * - it waits before painting. Every route resolves its own data and shows its own loader, so a boot spinner that appears
 *   for 50 ms and then hands over to a page loader is not one wait — it is two, in two different places. Below the
 *   threshold the page's loader is the only thing the reader sees; above it the app really is slow and saying so is worth
 *   the screen.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loading } from '../styles/design-system/Loading';

/** How long the boot (or a route chunk) may take before it is worth saying anything. */
const BOOT_SPINNER_DELAY_MS = 700;

export function BootLoading() {
  const { t } = useTranslation('common');
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const handle = window.setTimeout(() => setVisible(true), BOOT_SPINNER_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, []);

  if (!visible) return null;
  return (
    <div className="app-loading">
      <Loading label={t('appLoading')} />
    </div>
  );
}
