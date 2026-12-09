import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../styles/design-system';
import { DEFAULT_BUCKETS, isComparableMetric, type ChartSettings } from './objectSetChartsModel';
import type { ChartOrder } from '../../data/ontologyApi';

/**
 * One chart's question, edited **in the card**: how many, or how much — split by what, drawn how.
 *
 * It used to be a 208px popover anchored to the gear. Five fields in a floating box is cramped, it clipped against the
 * card, and on a touch device the gear was invisible (hover-only). Inside the card the form gets the card's width and a
 * grid, and no popover needs closing.
 *
 * A setting that cannot apply to the current shape is not offered at all: a bar/pie choice on a histogram, a split on a
 * pie, an interval count on text — each would be a control that does nothing.
 */
export function ObjectSetChartSettingsForm({
  settings,
  prop,
  numeric,
  comparing,
  options,
  onChange,
  onDone,
}: {
  settings: ChartSettings;
  /** The property is numeric, so it is drawn as intervals and the interval count is a real choice. */
  numeric?: boolean;
  /** The charted property: only a linked one can count the objects on the other side. */
  prop: string;
  /** A baseline is in play, so only the metrics that combine across two sets are on offer. */
  comparing?: boolean;
  options: { value: string; label: string }[];
  onChange: (next: ChartSettings) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation('explore');
  const metric = settings.metric ?? 'count';
  const kind = settings.kind ?? 'bars';
  /* A cross-tab is a shape of its own; a histogram's axis is intervals. Neither takes a bar/pie/stat choice. */
  const shapeChosen = Boolean(settings.split) || Boolean(numeric);
  const measured = metric !== 'count' && metric !== 'linked' && metric !== 'unique';
  return (
    <div className="object-set-chart-settings">
      <div className="object-set-chart-settings__fields">
        <FormField label={t('objectSet.chartMetric')}>
          <select
            className="ds-control ds-control--compact"
            value={metric}
            onChange={(event) => {
              const next = event.target.value as ChartSettings['metric'];
              /* Spread what is already there: choosing a metric used to drop the width, shape and ordering. */
              onChange({
                ...settings,
                metric: next === 'count' ? undefined : next,
                measure: next === 'count' || next === 'linked' ? undefined : settings.measure,
              });
            }}
          >
            <option value="count">{t('objectSet.metricCount')}</option>
            {prop.startsWith('@') ? <option value="linked">{t('objectSet.metricLinked')}</option> : null}
            <option value="sum">{t('objectSet.metricSum')}</option>
            <option value="avg">{t('objectSet.metricAvg')}</option>
            {/* Compared numbers must be combinable across two sets: counts add, sums add, means re-weight. */}
            <option value="min" disabled={comparing}>{t('objectSet.metricMin')}</option>
            <option value="max" disabled={comparing}>{t('objectSet.metricMax')}</option>
            {/* A percentile is the answer to "where is it worst" when a mean hides the tail — per value. It is not
                offered on the single-value chart: a set's p50 is not derivable from the p50s of its groups. */}
            <option value="p50" disabled={comparing || kind === 'stat'}>
              {t('objectSet.metricP50')}
            </option>
            <option value="p90" disabled={comparing || kind === 'stat'}>
              {t('objectSet.metricP90')}
            </option>
            {/* How many different values: a fact about the set, so it belongs to the single value above. */}
            {kind === 'stat' ? <option value="unique">{t('objectSet.metricUnique')}</option> : null}
          </select>
        </FormField>
        {comparing && !isComparableMetric(metric) ? (
          <p className="object-set-chart-settings__note">{t('objectSet.compareNeedsSummable')}</p>
        ) : null}
        {measured ? (
          <FormField label={t('objectSet.chartMeasure')}>
            <select
              className="ds-control ds-control--compact"
              value={settings.measure ?? ''}
              onChange={(event) =>
                onChange({ ...settings, metric, measure: event.target.value || undefined })
              }
            >
              <option value="">{t('objectSet.chartMeasurePick')}</option>
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        {shapeChosen ? null : (
          <FormField label={t('objectSet.chartKind')}>
            <select
              className="ds-control ds-control--compact"
              value={kind}
              onChange={(event) =>
                onChange({ ...settings, kind: event.target.value as ChartSettings['kind'] })
              }
            >
              <option value="bars">{t('objectSet.kindBars')}</option>
              <option value="pie">{t('objectSet.kindPie')}</option>
              <option value="stat">{t('objectSet.kindStat')}</option>
              <option value="table">{t('objectSet.kindTable')}</option>
            </select>
          </FormField>
        )}
        {kind === 'bars' && !numeric ? (
          <FormField label={t('objectSet.chartSplit')}>
            <select
              className="ds-control ds-control--compact"
              value={settings.split ?? ''}
              onChange={(event) => onChange({ ...settings, split: event.target.value || undefined })}
            >
              <option value="">{t('objectSet.chartSplitNone')}</option>
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        {numeric ? (
          <FormField label={t('objectSet.chartBuckets')}>
            <select
              className="ds-control ds-control--compact"
              value={String(settings.buckets ?? DEFAULT_BUCKETS)}
              onChange={(event) => onChange({ ...settings, buckets: Number(event.target.value) })}
            >
              {[5, 8, 12, 20].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </FormField>
        ) : (
          <FormField label={t('objectSet.chartOrder')}>
            <select
              className="ds-control ds-control--compact"
              value={settings.order ?? 'count-desc'}
              onChange={(event) =>
                onChange({
                  ...settings,
                  order:
                    event.target.value === 'count-desc'
                      ? undefined
                      : (event.target.value as ChartOrder),
                })
              }
            >
              <option value="count-desc">{t('objectSet.orderCountDesc')}</option>
              <option value="count-asc">{t('objectSet.orderCountAsc')}</option>
              <option value="value-asc">{t('objectSet.orderValueAsc')}</option>
              <option value="value-desc">{t('objectSet.orderValueDesc')}</option>
            </select>
          </FormField>
        )}
        {/* A keyword on the values themselves, not on the objects: 200 tiers need a way to find one in the card.
            Committed as it is typed, one request per pause rather than one per keystroke. */}
        {!numeric && !comparing ? (
          <ValueKeyword
            value={settings.valueQuery ?? ''}
            onChange={(valueQuery) => onChange({ ...settings, valueQuery })}
          />
        ) : null}
        <FormField label={t('objectSet.chartWidth')}>
          <select
            className="ds-control ds-control--compact"
            value={String(settings.span ?? 1)}
            onChange={(event) =>
              onChange({ ...settings, span: Number(event.target.value) === 2 ? 2 : 1 })
            }
          >
            <option value="1">{t('objectSet.widthOne')}</option>
            <option value="2">{t('objectSet.widthTwo')}</option>
          </select>
        </FormField>
      </div>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onDone}>
        {t('objectSet.chartSettingsDone')}
      </button>
    </div>
  );
}

/** The chart's own keyword box, kept local until the typing pauses. */
function ValueKeyword({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string | undefined) => void;
}) {
  const { t } = useTranslation('explore');
  const [typed, setTyped] = useState(value);
  useEffect(() => {
    if (typed === value) return;
    const timer = setTimeout(() => onChange(typed.trim() || undefined), 400);
    return () => clearTimeout(timer);
  }, [typed, value, onChange]);
  return (
    <FormField label={t('objectSet.chartValueQuery')}>
      <input
        className="ds-control ds-control--compact"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
    </FormField>
  );
}
