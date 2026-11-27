import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  fetchLinkTypes,
  fetchObjectType,
  fetchObjectInstances,
  fetchObjectTypes,
  type ObjectInstanceResponse,
  type ObjectTypeResponse,
  type LinkTypeResponse,
} from '../../data/ontologyApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { ListPage } from '../../styles/design-system/ListPage';
import { Loading } from '../../styles/design-system/Loading';
import {
  createExploration,
  fetchExploration,
  fetchExplorationLayout,
  fetchExplorations,
  filterTexts,
  type ExplorationLayoutChoice,
  patchExploration,
  type ExplorationResponse,
} from '../../data/explorationsApi';

import { useAuth } from '../../contexts/AuthContext';
import {
  fetchApplicableActions,
  type ActionApplicability,
} from '../../data/ontologyActionsApi';
import { ObjectSetActionDialog } from './ObjectSetActionDialog';
import { ObjectSetChartBoard } from './ObjectSetChartBoard';
import { ObjectSetResults } from './ObjectSetResults';
import { ObjectSetToolbar } from './ObjectSetToolbar';
import { useObjectSetCompare } from './useObjectSetCompare';

import { explorationSubtitle } from './explorationSubtitle';
import { inlineInput } from './useInlineActions';
import { ExplorationHeaderActions } from './ExplorationHeaderActions';
import { layoutChoiceParts } from './objectSetChartsModel';
import { useChartOrder } from './useChartOrder';
import { useResolvedColumns } from './useResolvedColumns';
import { useRowPaging } from './useRowPaging';
import { useCompareRows } from './useCompareRows';
import { useLayoutSaving } from './useLayoutSaving';
import { useTableActions } from './useTableActions';
import { selectedRows, useRowSelection } from './useRowSelection';
import { actionCount, useObjectSetAction } from './useObjectSetAction';
import { formatCharts, formatColumns, parseCharts, parseColumns, rowsQueryKey, seedMissing } from './objectSetUrl';
import { useBrowserHistory } from './useBrowserHistory';
import { useObjectSetOutcome } from './useObjectSetOutcome';
import { ObjectExplorationSaveDialog } from './ObjectExplorationSaveDialog';
import { ObjectSetFilters } from './ObjectSetFilters';
import { formatFilter } from './objectSetCondition';
import { addSpec, chartKey, type ChartSpec } from './objectSetChartsModel';
import { parseSortList, toggleSortTerm } from './objectSetSort';
import { useChartCatalog } from './useChartCatalog';
import './ObjectSet.scss';

/**
 * One exploration session: a type, its conditions, and two renderings of the same object set.
 *
 * The charts are the primary surface — clicking a value narrows the set and every chart re-aggregates — while
 * results is the same set as rows. Nothing here writes: object rows are edited in the manager, not while
 * analysing them.
 */
export function ObjectExplorationPage() {
  const { t } = useTranslation('explore');
  const { typeId = '' } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  /* Keyed by the query alone: a column or chart edit must not re-run the rows request. */
  const rowsKey = rowsQueryKey(searchParams);
  const filters = useMemo(() => new URLSearchParams(rowsKey).getAll('f'), [rowsKey]);
  const sort = searchParams.get('sort') ?? '';

  const [objectType, setObjectType] = useState<ObjectTypeResponse | null>(null);
  const [instances, setInstances] = useState<ObjectInstanceResponse[]>([]);
  /* How much of the set is on screen: a page size the reader chooses, plus the pages they asked for. */
  const { pageSize, setPageSize, rowLimit, loadMore } = useRowPaging();
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [rowsLoading, setRowsLoading] = useState(true);
  /* A refusal is not an empty set: a restricted model says why, and that reason has to stay on the page rather
     than fade out as a toast. */
  const [rowsError, setRowsError] = useState<string | null>(null);
  /* The object search lives in the URL (`?q=`), so "find objects of this type matching X" is a linkable address —
     that is what the home page hands over when a query names an object rather than a type. */
  const search = searchParams.get('q') ?? '';
  const setSearch = (value: string) => {
    const params = new URLSearchParams(searchParams);
    if (value) params.set('q', value);
    else params.delete('q');
    setSearchParams(params, { replace: true });
  };
  /* A saved exploration is this same page with its conditions restored: `?saved=<id>` names the row, and the
     row is re-evaluated on open (it stores conditions, never results). */
  const savedId = searchParams.get('saved');
  const [saved, setSaved] = useState<ExplorationResponse | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveShared, setSaveShared] = useState(false);
  const [saving, setSaving] = useState(false);
  /* Charts and columns are in the URL, like conditions and sort: an exploration is an addressable state, and a
     second copy in component state is a second history that the back button cannot see. */
  const chartSpecs = useMemo(() => parseCharts(searchParams.get('c')), [searchParams]);
  const layoutColumns = useMemo(() => parseColumns(searchParams.get('cols')), [searchParams]);
  const columnsChosen = searchParams.get('cols') !== null;
  const [links, setLinks] = useState<LinkTypeResponse[]>([]);
  /* What the menu may offer: asked of the backend, because only it can evaluate an action's submission criteria
     against this set. */
  const [actions, setActions] = useState<ActionApplicability[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const outcome = useObjectSetOutcome();
  /* The types on the other side of those links: a chart may read a neighbour's property, and the option list has to
     know what that neighbour declares. */
  const [typeById, setTypeById] = useState<Record<string, ObjectTypeResponse>>({});
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutChoices, setLayoutChoices] = useState<ExplorationLayoutChoice[]>([]);
  const [allSaved, setAllSaved] = useState<ExplorationResponse[]>([]);
  const { set: compareSet } = useObjectSetCompare();
  const { isAdmin } = useAuth();

  /**
   * Every change the reader makes is a new history entry, so the browser's Back button undoes it. Derived writes (the
   * charts a saved exploration carries, the initial seed) replace instead: they are part of arriving at the page, not
   * a step the reader took.
   */
  const updateParams = (
    mutate: (params: URLSearchParams) => void,
    options: { replace?: boolean } = {}
  ) => {
    const params = new URLSearchParams(searchParams);
    mutate(params);
    setSearchParams(params, { replace: options.replace ?? false });
  };

  /**
   * Charts and columns are written **together**: two calls in a row both start from the same snapshot, so the second
   * silently discards the first — which is how a saved exploration once opened with the type's built-in charts.
   *
   * A reader's edit is a history entry; a seed that comes with the page (a layout, a saved exploration) replaces it,
   * because arriving somewhere is not a step the reader took.
   */
  /** `columns === null` leaves the table's column choice alone — an empty list is a choice, "not chosen" is not. */
  const writeLayout = (charts: ChartSpec[] | null, columns: string[] | null, replace: boolean) =>
    updateParams((params) => {
      if (charts && charts.length > 0) params.set('c', formatCharts(charts));
      else params.delete('c');
      if (columns === null) return;
      params.set('cols', formatColumns(columns));
    }, { replace });

  const setFilters = (next: string[]) =>
    updateParams((params) => {
      params.delete('f');
      for (const filter of next) params.append('f', filter);
    });

  const undoRedo = useBrowserHistory();

  const setChartSpecs = (next: ChartSpec[] | null) => writeLayout(next, columnsChosen ? layoutColumns : null, false);
  const setLayoutColumns = (next: string[]) => writeLayout(chartSpecs, next, false);
  const seedLayout = (charts: ChartSpec[] | null, columns: string[]) =>
    writeLayout(charts, columns, true);

  const { toggleRow, toggleAllRows } = useRowSelection(instances, setSelected);

  const toggleSort = (prop: string) => {
    const next = toggleSortTerm(sort, prop);
    updateParams((params) => {
      if (next) params.set('sort', next);
      else params.delete('sort');
    });
  };

  useEffect(() => {
    let cancelled = false;
    if (!typeId) return;
    setLoading(true);
    void fetchObjectType(typeId)
      .then((row) => {
        if (!cancelled) setObjectType(row);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          toast.error(e instanceof Error ? e.message : t('objectSet.typeLoadFailed'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [typeId, t]);

  useEffect(() => {
    let cancelled = false;
    void fetchObjectTypes()
      .then((res) => {
        if (!cancelled) {
          setTypeById(Object.fromEntries(res.items.map((type) => [type.id, type])));
        }
      })
      .catch(() => {
        if (!cancelled) setTypeById({});
      });
    void fetchExplorations()
      .then((rows) => {
        if (!cancelled) setAllSaved(rows);
      })
      .catch(() => {
        if (!cancelled) setAllSaved([]);
      });
    void fetchLinkTypes()
      .then((res) => {
        if (!cancelled) setLinks(res.items);
      })
      .catch(() => {
        if (!cancelled) setLinks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [typeId]);

  useEffect(() => {
    if (!typeId) return;
    let cancelled = false;
    void fetchApplicableActions({
      object_type_id: typeId,
      conditions: filters,
      object_ids: [...selected],
    })
      .then((rows) => {
        if (!cancelled) setActions(rows);
      })
      .catch(() => {
        if (!cancelled) setActions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [typeId, filters, selected]);

  /* A selection is a claim about specific objects: when the set changes it no longer means anything. */
  useEffect(() => {
    setSelected(new Set());
  }, [filters, search]);

  /* A different set, or page size, is a different first page. */
  useEffect(() => {
    loadMore.reset();
  }, [typeId, filters, search, sort, pageSize]);

  /* A chart list belongs to one type: clear it when the type changes. */
  const loadedType = useRef<string | null>(null);
  const dismissOutcome = useRef(outcome.dismiss);
  dismissOutcome.current = outcome.dismiss;
  useEffect(() => {
    const previous = loadedType.current;
    if (previous === typeId) return;
    loadedType.current = typeId;
    /* Only a *change* of type clears the view: on arrival the URL already says what to show, and clearing it there
       deleted the charts a shared link carried. */
    if (previous !== null) seedLayout(null, []);
    setSelected(new Set());
    dismissOutcome.current();
  }, [typeId]);

  useEffect(() => {
    if (!typeId) return;
    let cancelled = false;
    // Clear first: a chart list belongs to one type. Carrying the previous type's props into the next exploration
    // leaves the grid empty, because every name it kept is unknown to the type being opened.
    //
    // A saved exploration already names its charts, and the two requests race — so this one yields when the URL
    // carries `?saved=`.
    if (!savedId) seedLayout(null, []);
    void fetchExplorationLayout(typeId)
      .then((res) => {
        if (cancelled) return;
        const charts = (res.layout?.charts as ChartSpec[] | undefined) ?? [];
        const props = charts.map((chart) => chart.prop).filter(Boolean);
        if (!savedId) {
          seedLayout(
            props.length > 0 ? charts : null,
            (res.layout?.columns as string[] | undefined) ?? []
          );
        }
        setLayoutChoices(res.available ?? []);
      })
      .catch(() => {
        if (!cancelled && !savedId) seedLayout(null, []);
      });
    return () => {
      cancelled = true;
    };
  }, [savedId, typeId]);

  const loadRows = useCallback(async () => {
    if (!typeId) return;
    setRowsLoading(true);
    setRowsError(null);
    try {
      const res = await fetchObjectInstances(typeId, {
        search: search.trim() || undefined,
        filters,
        sort: sort || undefined,
        limit: rowLimit,
      });
      setInstances(res.items);
      setTotal(res.total);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : t('objectSet.rowsFailed');
      setInstances([]);
      setTotal(null);
      setRowsError(message);
    } finally {
      setRowsLoading(false);
    }
  }, [typeId, search, filters, sort, rowLimit, t]);

  useEffect(() => {
    void loadRows();
  }, [loadRows]);

  useEffect(() => {
    if (!savedId) {
      setSaved(null);
      return;
    }
    let cancelled = false;
    void fetchExploration(savedId)
      .then((row) => {
        if (cancelled) return;
        setSaved(row);
        setSaveName(row.name);
        setSaveShared(row.visibility === 'shared');
        /* One write: conditions, sort, charts and columns are one arrival. Two `setSearchParams` calls both start
           from the same snapshot, so the second discards the first — which opened explorations with the type's
           built-in charts and every column. */
        const charts = (row.layout?.charts as ChartSpec[] | undefined) ?? [];
        const columns = (row.layout?.columns as string[] | undefined) ?? [];
        const layoutSort = (row.layout?.sorts as { prop: string; desc?: boolean }[] | undefined)?.[0];
        setSearchParams(
          (previous) => {
            const params = new URLSearchParams(previous);
            /* The row's conditions are the default this URL opens with. If the URL already carries conditions,
               they are the reader's (a shared link, or a condition added after arriving) and they win. */
            if (params.getAll('f').length === 0) {
              for (const text of filterTexts(row.filters)) params.append('f', text);
            }
            if (layoutSort) params.set('sort', `${layoutSort.desc ? '-' : ''}${layoutSort.prop}`);
            seedMissing(params, charts, columns);
            return params;
          },
          { replace: true }
        );
      })
      .catch(() => toast.error(t('objectSet.savedLoadFailed')));
    return () => {
      cancelled = true;
    };
  }, [savedId, setSearchParams, t]);

  const resolvedColumns = useResolvedColumns(links, typeId);

  const { properties, options: chartOptions, chartProperties, addable } = useChartCatalog({
    typeId,
    objectType,
    links,
    typeById,
    chartProps: chartSpecs ? chartSpecs.map((spec) => spec.prop) : null,
    hiddenProps: resolvedColumns,
  });

  /* The specs on screen, seeded by the layout and edited by the caller. */
  const specs: ChartSpec[] = useMemo(
    () => chartSpecs ?? chartProperties.map((prop) => ({ prop })),
    [chartProperties, chartSpecs]
  );

  const visibleColumns = useMemo(() => {
    /* Unticking every column used to fall back to all of them, so the last untick looked like nothing happened and
       "取消" was impossible. Absent `cols` is the only case that means "not chosen yet". */
    if (!columnsChosen) return properties.map((property) => property.name);
    const known = new Set(properties.map((property) => property.name));
    return layoutColumns.filter((name) => known.has(name));
  }, [layoutColumns, properties, columnsChosen]);

  const optionLabels = useMemo(
    () => Object.fromEntries(chartOptions.map((option) => [option.value, option.label])),
    [chartOptions]
  );

  const removeChart = (key: string) =>
    setChartSpecs(specs.filter((spec) => chartKey(spec) !== key));
  const { moveChart } = useChartOrder(specs, setChartSpecs);

  /* Pivot targets: every link touching this type, pointing at the object on the other side. */
  const pivots = useMemo(
    () =>
      links
        .filter(
          (link) =>
            link.source_object_type_id === typeId || link.target_object_type_id === typeId
        )
        .map((link) => {
          const outward = link.source_object_type_id === typeId;
          return {
            key: `${link.id}:${outward ? 'out' : 'in'}`,
            link: link.api_name ?? link.id,
            label: outward
              ? link.target_object_type_name ?? link.target_object_type_id
              : link.source_object_type_name ?? link.source_object_type_id,
            targetTypeId: outward ? link.target_object_type_id : link.source_object_type_id,
            viaName: link.name,
          };
        }),
    [links, typeId]
  );

  /* A pivot keeps the caller's conditions by moving them one hop out; a set that already crossed a link cannot be
     expressed on the other side without a second hop, so it is refused rather than widened. */
  const canPivot = filters.every((filter) => !filter.startsWith('@'));
  const pivotTo = (targetTypeId: string, linkName: string) => {
    const params = new URLSearchParams();
    for (const filter of filters) {
      const [prop, op, ...rest] = filter.split(':');
      params.append('f', `@${linkName}/${prop}:${op}:${rest.join(':')}`);
    }
    // The word the caller typed stays their question across the hop; only the subject changes.
    if (search.trim()) params.set('q', search.trim());
    const query = params.toString();
    navigate(`/object-explorer/explorations/${targetTypeId}${query ? `?${query}` : ''}`);
  };

  /** The layout currently on screen — what "save as my default" stores. */
  const currentLayout = useCallback(() => ({
    charts: specs,
    columns: visibleColumns,
    sorts: parseSortList(sort).map((term) => ({ prop: term.prop, desc: term.desc })),
  }), [specs, sort, visibleColumns]);

  const layoutSaver = useLayoutSaving({
    typeId,
    buildLayout: currentLayout,
    onChoices: setLayoutChoices,
    onReset: () => setChartSpecs(null),
  });

  const save = async () => {
    if (!typeId || !saveName.trim()) return;
    setSaving(true);
    try {
      const layout = currentLayout();
      if (saved) {
        const row = await patchExploration(saved.id, {
          name: saveName.trim(),
          visibility: saveShared ? 'shared' : 'private',
          filters,
          layout,
        });
        setSaved(row);
        toast.success(t('objectSet.savedUpdated'));
      } else {
        const row = await createExploration({
          name: saveName.trim(),
          object_type_id: typeId,
          filters,
          layout,
          visibility: saveShared ? 'shared' : 'private',
        });
        setSaved(row);
        updateParams((params) => params.set('saved', row.id), { replace: true });
        toast.success(t('objectSet.savedCreated'));
      }
      setSaveOpen(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : t('objectSet.savedFailed'));
    } finally {
      setSaving(false);
    }
  };

  const action = useObjectSetAction(({ name, succeeded }) => {
    outcome.capture(name, succeeded);
    setSelected(new Set());
    void loadRows();
  });

  const baseline = useCompareRows({ typeId, compareSet, search, limit: rowLimit });

  const table = useTableActions({
    actions,
    typeId,
    links,
    typeById,
    columns: visibleColumns,
    rows: instances,
  });

  /* An inline edit is one object and one value: no dialog, no selection. */
  const submitInline = (picked: ActionApplicability, row: { id: string }, value: unknown) =>
    void action.runInline(picked, row.id, inlineInput(picked, value));


  if (loading) return <Loading label={t('objectSet.typeLoading')} />;
  if (!objectType) return <EmptyState title={t('objectSet.typeMissing')} />;

  return (
    <ListPage
      className="object-exploration"
      title={saved ? saved.name : objectType.name}
      subtitle={explorationSubtitle(objectType, total, t)}
      actions={
        <ExplorationHeaderActions
          layoutOpen={layoutOpen}
          layoutChoices={layoutChoices}
          layoutSaving={layoutSaver.saving}
          isAdmin={isAdmin}
          onToggleLayout={() => setLayoutOpen((value) => !value)}
          onUseLayout={(choice) => {
            setLayoutOpen(false);
            const parts = layoutChoiceParts(choice);
            seedLayout(parts.charts, parts.columns);
          }}
          onSaveLayout={(scope) => {
            setLayoutOpen(false);
            void layoutSaver.saveAsMine(scope);
          }}
          onResetLayout={() => {
            setLayoutOpen(false);
            void layoutSaver.reset();
          }}
          actions={actions}
          selectedCount={selected.size}
          onPickAction={(picked) =>
            action.openFor(picked, picked.per_object ? 'selection' : 'single')
          }
          onPickActionSet={(picked) => action.openFor(picked, 'set')}
          onOpenSave={() => {
            setSaveName(saved?.name ?? objectType.name);
            setSaveOpen(true);
          }}
          savingNew={Boolean(saved)}
        />
      }
    >
      <ObjectSetToolbar
        search={search}
        onSearch={setSearch}
        pivots={pivots}
        canPivot={canPivot}
        pivotBlockedReason={t('objectSet.pivotNeedsPlainSet')}
        onPivot={pivotTo}
        canUndo={undoRedo.canUndo}
        canRedo={undoRedo.canRedo}
        onUndo={undoRedo.undo}
        onRedo={undoRedo.redo}
        addable={addable}
        onAddChart={(prop) => setChartSpecs(addSpec(specs, { prop }))}
      />

      <ObjectSetFilters
        filters={filters}
        properties={properties}
        /* Linked properties are offerable too: `@link/prop` is a legal condition ("方案 · 周期 等于 …"). */
        options={chartOptions}
        labels={optionLabels}
        onChange={setFilters}
      />

      {rowsError ? <p className="object-set-refusal">{rowsError}</p> : null}

      <ObjectSetChartBoard
          total={total}
          compareLabel={compareSet?.label ?? null}
          explorations={allSaved.filter(
            /* A baseline is the same set of things measured differently: another type's conditions cannot apply. */
            (row) => row.object_type_id === typeId && row.id !== saved?.id
          )}
          onCompare={(next) =>
            updateParams((params) => (next ? params.set('vs', next) : params.delete('vs')))
          }
          outcome={outcome.result}
          onDismissOutcome={outcome.dismiss}
          typeId={typeId}
          search={search}
          filters={filters}
          chartSpecs={specs}
          chartOptions={chartOptions}
          chartLabels={Object.fromEntries(chartOptions.map((option) => [option.value, option.label]))}
          compare={compareSet ?? undefined}
          refreshKey={outcome.refreshKey}
          onLoaded={outcome.onLoaded}
          onSettings={(key, next) => {
            /* A setting that says nothing is not a setting: keep only the keys that were chosen. */
            const current = specs.find((spec) => chartKey(spec) === key);
            const cleaned: ChartSpec = { prop: current?.prop ?? key };
            if (next.metric && next.metric !== 'count') {
              cleaned.metric = next.metric;
              if (next.measure) cleaned.measure = next.measure;
            }
            if (next.split) cleaned.split = next.split;
            setChartSpecs(specs.map((spec) => (chartKey(spec) === key ? cleaned : spec)));
          }}
          onPick={(prop, value) => setFilters([...filters, formatFilter(prop, 'eq', value)])}
          onPickPair={(prop, value, splitProp, splitValue) =>
            /* One cell, two conditions — the cell means "this row *and* this column". */
            setFilters([
              ...filters,
              formatFilter(prop, 'eq', value),
              formatFilter(splitProp, 'eq', splitValue),
            ])
          }
          onPickRange={(prop, from, to) =>
            /* An interval is two conditions: `>= from` and `< to`. One bar, one readable pair of chips. */
            setFilters([
              ...filters,
              formatFilter(prop, 'ge', String(from)),
              formatFilter(prop, 'lt', String(to)),
            ])
          }
          onRemove={removeChart}
          onMove={moveChart}
        />

      {/* The objects the charts describe, on the same screen: a chart tells you where they are, the table tells you
          which ones — and a mode you have to switch into is a table half the readers never find. */}
      {rowsLoading ? (
        <Loading label={t('objectSet.rowsLoading')} />
      ) : instances.length === 0 ? (
        <EmptyState title={t('objectSet.rowsEmpty')} />
      ) : (
        <ObjectSetResults
          total={total}
          instances={instances}
          properties={properties}
          visible={visibleColumns}
          sort={sort}
          selected={selected}
          onSort={toggleSort}
          onColumns={setLayoutColumns}
          columnDetails={table.columnDetails}
          rawColumns={table.rawColumns}
          onToggleRawColumn={table.toggleRawColumn}
          onToggle={toggleRow}
          onToggleAll={toggleAllRows}
          inlineActions={table.inlineActions}
          onInlineSubmit={submitInline}
          labels={table.columnLabels}
          columnHeaders={table.columnHeaders}
          baseline={baseline}
          shown={instances.length}
          pageSize={pageSize}
          onPageSize={setPageSize}
          onLoadMore={loadMore.next}
        />
      )}

      <ObjectSetActionDialog
        key={action.openAction?.id ?? 'none'}
        action={action.openAction}
        count={actionCount(action.scope, action.openAction, selected.size)}
        selectionTypeId={typeId}
        selection={selectedRows(instances, selected)}
        busy={action.busy}
        onClose={() => action.setOpenAction(null)}
        onSubmit={(input) =>
          void action.run(
            action.scope === 'set'
              ? { conditions: filters }
              : action.scope === 'single'
                ? { single: true }
                : { ids: [...selected] },
            input
          )
        }
      />

      <ObjectExplorationSaveDialog
        open={saveOpen}
        updating={Boolean(saved)}
        name={saveName}
        shared={saveShared}
        saving={saving}
        onName={setSaveName}
        onShared={setSaveShared}
        onClose={() => setSaveOpen(false)}
        onSave={() => void save()}
      />
    </ListPage>
  );
}