import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Link2 } from 'lucide-react';
import { toast } from 'sonner';

/**
 * Copy the address of what is on screen.
 *
 * The exploration's whole state is already in the URL — the keyword, the conditions, the charts, the columns, the
 * sort, the perspective — so "share this" needs no serialisation step, only a way to reach the clipboard.
 *
 * A quiet icon, not a fourth button: it sits beside three labelled controls and should not read as one of them. It
 * is as wide and as tall as the row it belongs to, so it does not sit a head shorter, and the confirmation is a toast
 * rather than a second label appearing inside the button (which would move the row).
 */
export function CopyLinkButton() {
  const { t } = useTranslation('explore');
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      /* Clipboard access can be refused (insecure context, permission): say nothing rather than claim success. */
      toast.error(t('objectSet.linkCopyFailed'));
      return;
    }
    setCopied(true);
    toast.success(t('objectSet.linkCopied'));
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      className={`object-set-copy${copied ? ' object-set-copy--done' : ''}`}
      aria-label={t('objectSet.copyLink')}
      title={t('objectSet.copyLink')}
      onClick={copy}
    >
      {copied ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />}
    </button>
  );
}
