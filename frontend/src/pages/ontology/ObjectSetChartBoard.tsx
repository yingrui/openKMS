import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelRight } from 'lucide-react';
import type { ObjectAggregateChart } from '../../data/ontologyApi';
import type { ExplorationResponse } from '../../data/explorationsApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { ObjectSetActionOutcome } from './ObjectSetActionOutcome';
import { ObjectSetCharts } from './ObjectSetCharts';
import { ObjectSetComparePicker } from './ObjectSetComparePicker';
import { isComparableMetric, type ChartSettings, type ChartSpec } from './objectSetChartsModel';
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
  compareLabel,
  explorations,
  onCompare,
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
}: {
  total: number | null;
  compareLabel: string | null;
  explorations: ExplorationResponse[];
  onCompare: (target: string) => void;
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
      <div className="object-set-section">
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
          <ObjectSetComparePicker
            label={compareLabel}
            explorations={explorations}
            onChange={onCompare}
            reason={
              chartSpecs.every((spec) => isComparableMetric(spec.metric))
                ? null
                : t('objectSet.compareNeedsSummable')
            }
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={railOpen}
            onClick={onToggleRail}
          >
            <PanelRight size={14} aria-hidden />
            {t('objectSet.previewTitle')}
          </button>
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
      )}
    </>
  );
}
