import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Dialog, FormField } from '../../styles/design-system';
import {
  createDomainContext,
  type DomainContextResponse,
} from '../../data/externalServicesApi';

export function DomainContextFormDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (context: DomainContextResponse) => void | Promise<void>;
}) {
  const { t } = useTranslation('ontology');
  const [apiName, setApiName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setApiName('');
      setDisplayName('');
      setDescription('');
    }
  }, [open]);

  const canSave =
    /^[a-zA-Z][a-zA-Z0-9_]*$/.test(apiName.trim()) && displayName.trim().length > 0;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const context = await createDomainContext({
        api_name: apiName.trim(),
        display_name: displayName.trim(),
        description: description.trim() || undefined,
      });
      toast.success(t('editor.external.contextCreated'));
      await onSaved(context);
      onClose();
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('editor.external.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('editor.external.addContext')}
      size="md"
      closeDisabled={saving}
      closeAriaLabel={t('shared.close')}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
            {t('shared.cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!canSave || saving}>
            {saving ? t('shared.saving') : t('shared.save')}
          </button>
        </>
      }
    >
      <FormField label={t('editor.external.contextApiName')}>
        <input
          className="ds-control"
          value={apiName}
          onChange={(event) => setApiName(event.target.value)}
          placeholder="fulfillment"
        />
      </FormField>
      <FormField label={t('editor.external.contextDisplayName')}>
        <input
          className="ds-control"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
        />
      </FormField>
      <FormField label={t('editor.external.contextVision')} hint={t('editor.external.contextVisionHint')}>
        <textarea
          className="ds-control"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={3}
        />
      </FormField>
    </Dialog>
  );
}
