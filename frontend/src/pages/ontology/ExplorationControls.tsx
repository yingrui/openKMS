import type { PropertyDef } from '../../data/ontologyApi';
import type { ExplorationResponse } from '../../data/explorationsApi';
import { CompareSetDialog } from './CompareSetDialog';
import { formatCustomCompare } from './compareSet';
import { ObjectSetFilters } from './ObjectSetFilters';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ObjectSetToolbar, type FollowLinkOption } from './ObjectSetToolbar';
import type { Perspective } from './objectSetUrl';

/**
 * The exploration's control strip: take a change back, search, follow a link, add a chart, switch view — and the
 * conditions.
 *
 * One component because they are one strip: the toolbar acts on the set, the chips say what the set is, and a page
 * that owns an exploration should not be assembling either.
 */
export function ExplorationControls({
  search,
  onSearch,
  followLinks,
  canFollow,
  followBlockedReason,
  onFollowLink,
  addable,
  onAddChart,
  perspective,
  onPerspective,
  compareLabel,
  compareChoices,
  compareBlockedReason,
  onCompare,
  filters,
  properties,
  options,
  labels,
  typeId,
  onFilters,
  rowsError,
}: {
  search: string;
  onSearch: (next: string) => void;
  followLinks: FollowLinkOption[];
  canFollow: boolean;
  followBlockedReason: string;
  onFollowLink: (targetTypeId: string, link: string) => void;
  addable: { value: string; label: string }[];
  onAddChart: (prop: string) => void;
  perspective: Perspective;
  onPerspective: (next: Perspective) => void;
  compareLabel: string | null;
  compareChoices: ExplorationResponse[];
  compareBlockedReason: string | null;
  onCompare: (target: string) => void;
  filters: string[];
  properties: PropertyDef[];
  options: { value: string; label: string }[];
  labels: Record<string, string>;
  typeId?: string;
  onFilters: (next: string[]) => void;
  rowsError: string | null;
}) {
  const { t } = useTranslation('explore');
  const [compareOpen, setCompareOpen] = useState(false);
  return (
    <>
      <ObjectSetToolbar
        search={search}
        onSearch={onSearch}
        followLinks={followLinks}
        canFollow={canFollow}
        followBlockedReason={followBlockedReason}
        onFollowLink={onFollowLink}
        addable={addable}
        onAddChart={onAddChart}
        perspective={perspective}
        onPerspective={onPerspective}
        compareLabel={compareLabel}
        compareChoices={compareChoices}
        compareBlockedReason={compareBlockedReason}
        onCompare={onCompare}
        onCustomCompare={() => setCompareOpen(true)}
        compareEveryoneReason={
          filters.length === 0 && search.trim() === '' ? t('objectSet.compareEveryoneIsSet') : null
        }
      />
      <ObjectSetFilters
        filters={filters}
        properties={properties}
        /* Linked properties are offerable too: `@link/prop` is a legal condition ("方案 · 周期 等于 …"). */
        options={options}
        labels={labels}
        typeId={typeId}
        search={search}
        onChange={onFilters}
      />
      {rowsError ? <p className="object-set-refusal">{rowsError}</p> : null}
      <CompareSetDialog
        open={compareOpen}
        typeId={typeId ?? null}
        search={search}
        properties={properties}
        options={options}
        labels={labels}
        onClose={() => setCompareOpen(false)}
        onApply={(next) => onCompare(formatCustomCompare(next))}
      />
    </>
  );
}
