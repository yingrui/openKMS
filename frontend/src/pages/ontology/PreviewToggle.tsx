import { useTranslation } from 'react-i18next';
import { PanelRight } from 'lucide-react';

/**
 * The preview panel's toggle.
 *
 * One control, two homes: in the charts header while the panel is closed, and in the panel's own header while it is
 * open — a control belongs next to what it controls, and a reader looking at the panel should not have to find the
 * way out of it back in another row. Icon-only, so the accessible name and the tooltip are its label, and the pressed
 * state is what tells the two homes apart.
 */
export function PreviewToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation('explore');
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm object-set-preview-toggle"
      aria-pressed={open}
      aria-label={t('objectSet.previewTitle')}
      title={t('objectSet.previewTitle')}
      onClick={onToggle}
    >
      <PanelRight size={14} aria-hidden />
    </button>
  );
}
