import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Link2 } from 'lucide-react';

/**
 * Copy the address of what is on screen.
 *
 * The exploration's whole state is already in the URL — the keyword, the conditions, the charts, the columns, the
 * sort, the perspective — so "share this" needs no serialisation step, only a way to reach the clipboard. It is the
 * cheapest thing an external system can be handed, and it is the same string the browser shows.
 */
export function CopyLinkButton() {
  const { t } = useTranslation('explore');
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      /* Clipboard access can be refused (insecure context, permission): say nothing rather than claim success. */
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      className="btn btn-secondary"
      aria-label={t(copied ? 'objectSet.linkCopied' : 'objectSet.copyLink')}
      title={t(copied ? 'objectSet.linkCopied' : 'objectSet.copyLink')}
      onClick={copy}
    >
      {copied ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
    </button>
  );
}
