import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../../../styles/design-system/Dialog';

/** Name the chain and save it as a Search Around for the start type (Vertex's save dialog). */
export function SearchAroundSaveDialog({
  saving,
  onSave,
  onClose,
}: {
  saving: boolean;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('objectExplorer');
  const [name, setName] = useState('');
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('graphSaveAroundTitle')}
      className="object-graph__save-dialog"
      dismissOnOverlay
    >
      <div className="object-graph__save">
        <input
          className="ds-control"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('graphSaveAroundName')}
          aria-label={t('graphSaveAroundName')}
        />
        <div className="object-graph__save-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            {t('graphCancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!name.trim() || saving}
            onClick={() => onSave(name.trim())}
          >
            {t('graphSave')}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
