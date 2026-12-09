/**
 * The boot state: the app shell has not resolved yet, so this is the whole screen.
 *
 * It waits before painting, and the wait is deliberately longer than a normal boot. Every route resolves its own data
 * and shows its own loader, so a boot spinner that appears for 300 ms and then hands over to a page loader is not one
 * wait — it is two, in two different places. Below the threshold the page's loader is the only thing the reader sees;
 * above it the app really is slow and saying so is worth the screen.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';

/** How long the boot may take before it is worth saying anything. */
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
    <div className="app-loading" role="status" aria-live="polite">
      <Loader2 className="ds-loading__spinner" size={28} aria-hidden />
      <span>{t('appLoading')}</span>
    </div>
  );
}
