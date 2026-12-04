import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dialog } from '../../styles/design-system';
import type { PropertyDef } from '../../data/ontologyApi';
import { ObjectSetFilters } from './ObjectSetFilters';

/**
 * A comparison set written on the spot: the conditions of the *other* set, without saving it first.
 *
 * The documented third baseline next to "everyone" and a saved exploration — "compare this year's cohort with next
 * year's, filtered this way". It reuses the condition builder the current set uses, because a set is a set; what
 * differs is that these conditions never touch the address's `f`, only the baseline.
 */
export function CompareSetDialog({
  open,
  typeId,
  search,
  properties,
  options,
  labels,
  onClose,
  onApply,
}: {
  open: boolean;
  typeId: string | null;
  search: string;
  properties: PropertyDef[];
  options: { value: string; label: string }[];
  labels: Record<string, string>;
  onClose: () => void;
  onApply: (filters: string[]) => void;
}) {
  const { t } = useTranslation('explore');
  /* Reopening starts from an empty set: the dialog is "write one", not "edit the one in the address" — that one is
     already on screen, and a half-edited baseline would leave the charts measuring something nobody asked for. */
  const [filters, setFilters] = useState<string[]>([]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t('objectSet.compareCustomTitle')}
      closeAriaLabel={t('shared.close')}
      size="md"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('shared.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onApply(filters);
              onClose();
            }}
          >
            {t('objectSet.compareCustomApply')}
          </button>
        </>
      }
    >
      <p className="ds-dialog__hint">{t('objectSet.compareCustomHint')}</p>
      <ObjectSetFilters
        filters={filters}
        properties={properties}
        options={options}
        labels={labels}
        typeId={typeId ?? undefined}
        search={search}
        onChange={setFilters}
      />
    </Dialog>
  );
}
