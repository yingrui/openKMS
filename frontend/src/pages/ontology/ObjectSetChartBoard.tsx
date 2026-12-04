import { useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { ObjectSetActionOutcome } from './ObjectSetActionOutcome';
import { ObjectSetCharts } from './ObjectSetCharts';
import { PreviewToggle } from './PreviewToggle';
import type { ChartSettings, ChartSpec } from './objectSetChartsModel';
import type { ActionOutcome } from './useObjectSetOutcome';

/**
 * The chart perspective as one unit: the compare control, the outcome of an action, and the charts themselves.
 *
 * It is a component rather than a block of JSX because the three are one thought — what the numbers are, what they
 * are measured against, and what just changed — and because the page that owns the exploration is not the place to
 * describe a chart board.
 */
export function ObjectSetChartBoard({
  total,
  outcome,
  onDismissOutcome,
  typeId,
  search,
  filters,
  chartSpecs,
  chartsReady,
  chartOptions,
  chartLabels,
  compare,
  refreshKey,
  onLoaded,
  onSettings,
  onPick,
  onPickPair,
  onPickRange,
  onRemove,
  onMove,
  railOpen,
  onToggleRail,
  rail,
}: {
  total: number | null;
  outcome: ActionOutcome | null;
  onDismissOutcome: () => void;
  typeId: string;
  search: string;
  filters: string[];
  chartSpecs: ChartSpec[];
  /** The type has loaded: an empty spec list before that means "unknown", not "nothing to chart". */
  chartsReady: boolean;
  chartOptions: { value: string; label: string }[];
  chartLabels: Record<string, string>;
  compare?: { filters: string[]; label: string };
  refreshKey: number;
  onLoaded: (charts: ObjectAggregateChart[]) => void;
  onSettings: (key: string, next: ChartSettings) => void;
  onPick: (prop: string, value: string, mode: 'keep' | 'exclude', extend?: boolean) => void;
  onPickPair: (
    prop: string,
    value: string,
    splitProp: string,
    splitValue: string,
    mode: 'keep' | 'exclude'
  ) => void;
  onPickRange: (prop: string, from: number, to: number) => void;
  onRemove: (prop: string) => void;
  onMove: (prop: string, directionOrKey: -1 | 1 | string) => void;
  /** The results rail: shown/hidden from the charts it sits beside. */
  railOpen: boolean;
  onToggleRail: () => void;
  /** The preview panel, when open. Rendered beside the charts, below the section label, so both columns start at the
   *  same line — the label says CHARTS, and a panel that starts on the label's line claims to be part of it. */
  rail?: ReactNode;
}) {
  const { t } = useTranslation('explore');
  /* What clicking a value means. Palantir keeps this per chart; one switch for the board is the same choice with one
     place to look for it, and it applies to every value chart at once. */
  const [pickMode, setPickMode] = useState<'keep' | 'exclude'>('keep');
  return (
    <>
      {total === 0 ? (
        <EmptyState title={t('objectSet.setEmpty')} description={t('objectSet.setEmptyHint')} />
      ) : null}
      <div className={`object-set-section${rail ? ' object-set-section--split' : ''}`}>
        <h2 className="object-set-section__title">{t('objectSet.chartsTitle')}</h2>
        {/* The rail belongs to what it describes: the way to it sits with the charts, next to Compare. */}
        <div className="object-set-section__controls">
          <label className="object-set-pick-mode">
            <span>{t('objectSet.pickMode')}</span>
            <select
              className="ds-control ds-control--compact"
              value={pickMode}
              onChange={(event) => setPickMode(event.target.value as 'keep' | 'exclude')}
            >
              <option value="keep">{t('objectSet.pickKeep')}</option>
              <option value="exclude">{t('objectSet.pickExclude')}</option>
            </select>
          </label>
          {/* Closed: the way in. Open: the same control lives in the panel's header, next to what it controls. */}
          {railOpen ? null : <PreviewToggle open={false} onToggle={onToggleRail} />}
        </div>
      </div>
      {outcome ? (
        <ObjectSetActionOutcome
          actionName={outcome.name}
          changed={outcome.succeeded}
          changes={outcome.changes}
          onDismiss={onDismissOutcome}
        />
      ) : null}
      {total === 0 ? null : (
      <div className={`object-set-section__body${rail ? ' object-set-section__body--split' : ''}`}>
      <ObjectSetCharts
        typeId={typeId}
        search={search}
        filters={filters}
        specs={chartSpecs}
        typeReady={chartsReady}
        options={chartOptions}
        labels={chartLabels}
        compare={compare}
        refreshKey={refreshKey}
        onLoaded={onLoaded}
        onSettings={onSettings}
        onPick={(prop, value, extend) => onPick(prop, value, pickMode, extend)}
        onPickPair={(prop, value, splitProp, splitValue) =>
          onPickPair(prop, value, splitProp, splitValue, pickMode)
        }
        onPickRange={onPickRange}
        onRemove={onRemove}
        onMove={onMove}
        canMove={chartSpecs.length > 1}
      />
      {rail}
      </div>
      )}
    </>
  );
}
