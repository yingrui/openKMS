import { useCallback, useRef, useState } from 'react';
import { useDismissable } from '../../hooks/useDismissable';
import { useTranslation } from 'react-i18next';
import { ObjectSetChartAdd } from './ObjectSetChartAdd';
import { ObjectSetComparePicker } from './ObjectSetComparePicker';
import { ObjectSetSearch } from './ObjectSetSearch';
import { ResourceViewToggle } from '../../styles/design-system/ResourceViewToggle';
import type { Perspective } from './objectSetUrl';
import type { ExplorationResponse } from '../../data/explorationsApi';

export interface FollowLinkOption {
  key: string;
  label: string;
  viaName: string;
  targetTypeId: string;
  link: string;
}

/**
 * The exploration's controls: take back the last change, search the set, or change its subject through a link.
 *
 * Undo sits first because it is the one control a reader reaches for mid-thought; the link menu is last because
 * changing the subject is a different question, not another filter.
 */
export function ObjectSetToolbar({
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
  onCustomCompare,
  compareEveryoneReason,
}: {
  search: string;
  onSearch: (next: string) => void;
  followLinks: FollowLinkOption[];
  canFollow: boolean;
  followBlockedReason: string;
  onFollowLink: (targetTypeId: string, link: string) => void;
  /** Properties a chart can be added for, and the handler. The action lives here, not inside the chart grid. */
  addable: { value: string; label: string }[];
  onAddChart: (prop: string) => void;
  perspective: Perspective;
  onPerspective: (next: Perspective) => void;
  /** The baseline's name, or null when the charts are not compared with anything. */
  compareLabel: string | null;
  /** Saved explorations of this type: the baselines that can be picked. */
  compareChoices: ExplorationResponse[];
  /** Why comparing is not on offer right now, or null when it is. */
  compareBlockedReason: string | null;
  onCompare: (target: string) => void;
  onCustomCompare?: () => void;
  compareEveryoneReason?: string | null;
}) {
  const { t } = useTranslation('explore');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, close, rootRef);

  return (
    <div className="object-set-toolbar">
      <ObjectSetSearch search={search} onSearch={onSearch} />
      {/* Always in the same place: a view nobody can find is a view that does not exist. */}
      <ResourceViewToggle
        modes={['explore', 'results'] as const}
        value={perspective}
        onChange={onPerspective}
        labels={{
          explore: t('objectSet.perspectiveExplore'),
          results: t('objectSet.perspectiveResults'),
        }}
      />
      <ObjectSetComparePicker
        label={compareLabel}
        explorations={compareChoices}
        onChange={onCompare}
        reason={compareBlockedReason}
        onCustom={onCustomCompare}
        everyoneReason={compareEveryoneReason}
      />
      {followLinks.length > 0 ? (
        <div className="object-set-follow-link" ref={rootRef}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-expanded={open}
            disabled={!canFollow}
            title={canFollow ? undefined : followBlockedReason}
            onClick={() => setOpen((value) => !value)}
          >
            {t('objectSet.followLink')}
          </button>
          {open && canFollow ? (
            <div className="object-set-follow-link__panel" role="menu">
              {followLinks.map((target) => (
                <button
                  key={target.key}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onFollowLink(target.targetTypeId, target.link);
                  }}
                >
                  <span>{target.label}</span>
                  <span className="object-set-follow-link__via">
                    {t('objectSet.followVia', { name: target.viaName })}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <ObjectSetChartAdd options={addable} onAdd={onAddChart} />
    </div>
  );
}
