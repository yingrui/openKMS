import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  LinkTypeResponse,
  ObjectTypeResponse,
  PropertyDef,
} from '../../data/ontologyApi';
import { defaultChartProps } from './defaultCharts';
import { linkOptions, linkedChartOptions as linkedOptionsFor } from './linkedChartOptions';

/**
 * What this exploration can chart: the type's own properties, the neighbours' reachable through one link, and the
 * subset currently charted.
 *
 * `chartProps` is the order the caller chose; everything here derives from it plus the ontology, so a property that
 * was removed from the type simply disappears instead of drawing an empty chart.
 */
export function useChartCatalog({
  typeId,
  objectType,
  links,
  typeById,
  chartProps,
  hiddenProps,
}: {
  typeId: string;
  objectType: ObjectTypeResponse | null;
  links: LinkTypeResponse[];
  typeById: Record<string, ObjectTypeResponse>;
  chartProps: string[] | null;
  /** Columns a link resolves to another object: charting the stored id would show uuids, so the resolved form is the
   *  only option offered (`@link/property`). */
  hiddenProps?: Set<string>;
}) {
  const properties: PropertyDef[] = useMemo(
    () => (objectType?.properties ?? []),
    [objectType]
  );

  const linkedOptions = useMemo(
    () => linkedOptionsFor(links, typeById, typeId),
    [links, typeById, typeId]
  );

  /* Conditions may be about a link itself ("has one of these"), which no chart can be. */
  const linkConditions = useMemo(() => linkOptions(links, typeById, typeId), [links, typeById, typeId]);

  /* The charts on screen: a layout seeds them once, then the caller edits the list — add, remove, move. */
  const builtinCharts = useMemo(
    () =>
      defaultChartProps({
        properties,
        displayProperty: objectType?.display_property,
        keyProperties: objectType?.key_properties,
        hidden: hiddenProps,
      }),
    [hiddenProps, objectType, properties]
  );

  const { t } = useTranslation('explore');
  const options = useMemo(
    () => [
      ...properties
        .filter((p) => !hiddenProps?.has(p.name))
        // A derived property is marked where it is offered: otherwise a reader has to already know that the value
        // was computed by a rule to trust it.
        .map((p) => ({
          value: p.name,
          label: p.derived ? `${p.name} (${t('objectSet.derived')})` : p.name,
        })),
      ...linkedOptions,
    ],
    [hiddenProps, linkedOptions, properties, t]
  );

  const known = useMemo(() => new Set(options.map((option) => option.value)), [options]);

  /* Keyed by **content**, not by the arrays that produce it: `links` and `typeById` arrive a second apart, each
     rebuilding `hiddenProps`/`known`, and a fresh array identity here made the chart list "change" — so the charts were
     fetched again with the very same properties (four aggregate calls on a page with nothing to load). */
  const chartNames = (chartProps ?? builtinCharts).filter((name) => known.has(name));
  const chartNamesKey = chartNames.join('\u0000');
  const chartProperties = useMemo(
    () => (chartNamesKey ? chartNamesKey.split('\u0000') : []),
    [chartNamesKey]
  );

  const addable = useMemo(
    () => options.filter((option) => !chartProperties.includes(option.value)),
    [chartProperties, options]
  );

  /* What a condition may name — links included — and the labels a chip and a chart title read a property by. */
  const filterOptions = useMemo(() => [...options, ...linkConditions], [linkConditions, options]);
  const optionLabels = useMemo(
    () => Object.fromEntries(filterOptions.map((option) => [option.value, option.label])),
    [filterOptions]
  );

  return { properties, options, filterOptions, optionLabels, chartProperties, addable };
}
