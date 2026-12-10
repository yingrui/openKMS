import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchLinkTypes,
  fetchObjectType,
  fetchObjectTypes,
  type ObjectTypeResponse,
  type LinkTypeResponse,
} from '../../data/ontologyApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { ListPage } from '../../styles/design-system/ListPage';
import { Loading } from '../../styles/design-system/Loading';
import {
  fetchExploration,
  fetchExplorationLayout,
  fetchExplorations,
  filterTexts,
  type ExplorationLayoutChoice,
  type ExplorationResponse,
} from '../../data/explorationsApi';

import { useAuth } from '../../contexts/AuthContext';
import {
  fetchApplicableActions,
  type ActionApplicability,
} from '../../data/ontologyActionsApi';
import { ExplorationResultsView } from './ExplorationResultsView';
import { ExplorationExploreView } from './ExplorationExploreView';
import { formatObjectRef, parseObjectRef, useObjectView } from './useObjectView';
import { savedExplorationPath } from '../shared/explorationPath';
import { ExplorationControls } from './ExplorationControls';
import { isComparableMetric } from './objectSetChartsModel';
import { useObjectSetCompare } from './useObjectSetCompare';

import { explorationSubtitle } from './explorationSubtitle';
import { inlineInput } from './useInlineActions';
import { ExplorationHeaderActions } from './ExplorationHeaderActions';
import { layoutChoiceParts, layoutColumns, layoutPerspective } from './objectSetChartsModel';
import { useColumnLayoutState } from './useColumnLayoutState';
import { useExplorationRows } from './useExplorationRows';
import { usePreviewRailOpen } from './usePreviewRailOpen';
import { hasUnsavedLayout } from './unsavedLayout';
import { useChartBoardActions } from './useChartBoardActions';
import { ExplorationActionDialog } from './ExplorationActionDialog';
import { useResolvedColumns } from './useResolvedColumns';
import { useRowPaging } from './useRowPaging';
import { useCompareRows } from './useCompareRows';
import { useLayoutSaving } from './useLayoutSaving';
import { useTableActions } from './useTableActions';
import { useRowSelection } from './useRowSelection';
import { useObjectSetAction } from './useObjectSetAction';
import {
  chartParams,
  formatColumns,
  parseCharts,
  parsePerspective,
  parseColumns,
  rowsQueryKey,
  seedMissing,
  type Perspective,
} from './objectSetUrl';
import { useObjectSetOutcome } from './useObjectSetOutcome';
import { CopyLinkButton } from './CopyLinkButton';
import { ObjectExplorationSaveDialog } from './ObjectExplorationSaveDialog';
import { saveExploration } from './saveExploration';
import { addSpec, type ChartSpec } from './objectSetChartsModel';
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
  const { typeId: pathTypeId = '', savedId: pathSavedId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const savedId = pathSavedId ?? '';
  const [savedRowTypeId, setSavedRowTypeId] = useState('');
  const typeId = pathTypeId || savedRowTypeId; // a type exploration names it; a saved one learns it from the row

  /* Keyed by the query alone: a column or chart edit must not re-run the rows request. */
  const rowsKey = rowsQueryKey(searchParams);
  const filters = useMemo(() => new URLSearchParams(rowsKey).getAll('f'), [rowsKey]);
  const sort = searchParams.get('sort') ?? '';

  const [objectType, setObjectType] = useState<ObjectTypeResponse | null>(null);
  /* How much of the set is on screen: a page size the reader chooses, plus the pages they asked for. */
  const { pageSize, setPageSize, rowLimit, loadMore } = useRowPaging();
  const [loading, setLoading] = useState(true);
  /* A refusal is not an empty set: a restricted model says why, and that reason has to stay on the page rather
     than fade out as a toast. */
  /* The object search lives in the URL (`?q=`), so "find objects of this type matching X" is a linkable address —
     that is what the home page hands over when a query names an object rather than a type. */
  const search = searchParams.get('q') ?? '';
  const setSearch = (value: string) => {
    const params = new URLSearchParams(searchParams);
    if (value) params.set('q', value);
    else params.delete('q');
    setSearchParams(params, { replace: true });
  };
  const [saved, setSaved] = useState<ExplorationResponse | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveShared, setSaveShared] = useState(false);
  const [saving, setSaving] = useState(false);
  /* Charts and columns are in the URL, like conditions and sort: an exploration is an addressable state, and a
     second copy in component state is a second history that the back button cannot see. */
  const chartSpecs = useMemo(() => parseCharts(searchParams.getAll('c')), [searchParams]);
  /* Which view of the set is on screen. The address wins; a saved layout or the type's layout supplies the default. */
  const [defaultPerspective, setDefaultPerspective] = useState<Perspective>('explore');
  const perspective = parsePerspective(searchParams.get('p')) ?? defaultPerspective;
  /* The rail orders itself: "which objects" is a different question from the table's. */
  const previewSort = searchParams.get('ps') ?? '';
  const rows = useExplorationRows({
    typeId,
    search,
    filters,
    perspective,
    sort,
    previewSort,
    rowLimit,
  });
  const { instances, total } = rows;
  const [railOpen, setRailOpen] = usePreviewRailOpen(); // put away while reading a set's shape, remembered next time
  /* `?o=<typeId>:<objectId>`: the object a reader opened — Back closes it. Memoised on the address: a fresh object
     each render would re-run the read each render. */
  const objectRef = useMemo(() => parseObjectRef(searchParams.get('o')), [searchParams]);
  const objectView = useObjectView(objectRef, (next) =>
    updateParams((params) => params.set('o', formatObjectRef(next)))
  );
  /* A row is an object of this type; following a link extends the trail the panel steps back along. */
  const openObject = (objectTypeId: string, objectId: string, from: 'row' | 'link' = 'row') =>
    objectView.open({ typeId: objectTypeId, objectId }, from);
  const openRow = (objectId: string) => openObject(typeId, objectId);
  const storedColumns = useMemo(() => parseColumns(searchParams.get('cols')), [searchParams]);
  /* How the table is drawn — widths, pinned columns, order — is a preference about a screen, so it lives in the layout
     a type opens with rather than in the address that says what the exploration is. */
  const columnLayout = useColumnLayoutState();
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
  const { target: compareTarget, set: compareSet } = useObjectSetCompare();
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
  /** `tables === null` leaves the tables alone — a chart edit must not decide how many tables there are. */
  const writeLayout = (
    charts: ChartSpec[] | null,
    columns: string[] | null,
    replace: boolean,
    view: Perspective | null = null
  ) =>
    updateParams((params) => {
      params.delete('c');
      for (const value of charts ? chartParams(charts) : []) params.append('c', value);
      if (columns !== null) params.set('cols', formatColumns(columns));
      if (view) params.set('p', view);
    }, { replace });

  const setFilters = (next: string[]) =>
    updateParams((params) => {
      params.delete('f');
      for (const filter of next) params.append('f', filter);
    });

  const setChartSpecs = (next: ChartSpec[] | null) => writeLayout(next, null, false);
  const setColumns = (next: string[]) => writeLayout(chartSpecs, next, false);
  const seedLayout = (charts: ChartSpec[] | null, columns: string[], view: Perspective | null) =>
    writeLayout(charts, columns, true, view);
  const setPerspective = (next: Perspective) => writeLayout(null, null, false, next);
  const setPreviewSort = (next: string) =>
    updateParams((params) => (next ? params.set('ps', next) : params.delete('ps')));

  const { toggleRow, toggleAllRows } = useRowSelection(rows.instances, setSelected);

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
    /* Hidden types too: a hidden neighbour is still a neighbour, and a chart may read through its link. */
    void fetchObjectTypes({ includeHidden: true })
      .then((res) => {
        if (!cancelled) setTypeById(Object.fromEntries(res.items.map((type) => [type.id, type])));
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
    /* A saved exploration learns its type from the row: that gap is not a change of type (treating it as one cleared
       `c`/`cols`, and the columns came back as "none chosen"). */
    if (!typeId) return;
    const previous = loadedType.current;
    if (previous === typeId) return;
    loadedType.current = typeId;
    /* Only a *change* of type clears the view: on arrival the URL already says what to show, and clearing it there
       deleted the charts a shared link carried. */
    if (previous !== null) seedLayout(null, [], null);
    setSelected(new Set());
    dismissOutcome.current();
  }, [typeId]);

  useEffect(() => {
    if (!typeId) return;
    let cancelled = false;
    /* The type's layout is the default for an address that names no charts and no tables. It used to be written
       unconditionally on arrival, which replaced a shared link's own `c`/`cols` with the built-in ones — and clearing
       first is unnecessary now that both live in the address: switching type navigates to a new one. */
    void fetchExplorationLayout(typeId)
      .then((res) => {
        if (cancelled) return;
        const charts = ((res.layout?.charts as ChartSpec[] | undefined) ?? []).filter(
          (chart) => chart.prop
        );
        setDefaultPerspective(layoutPerspective(res.layout) ?? 'explore');
        columnLayout.seed(res.layout);
        if (!savedId) {
          updateParams(
            (params) =>
              seedMissing(params, charts, layoutColumns(res.layout), layoutPerspective(res.layout)),
            { replace: true }
          );
        }
        setLayoutChoices(res.available ?? []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [savedId, typeId]);


  useEffect(() => {
    if (!savedId) {
      setSaved(null);
      return;
    }
    let cancelled = false;
    void fetchExploration(savedId)
      .then((row) => {
        if (cancelled) return;
        /* The address never names both subjects now, so this cannot trigger from a page URL; kept against a route that
           might hand a type and a row together again. */
        if (pathTypeId && row.object_type_id !== pathTypeId) {
          setSaved(null);
          toast.error(t('objectSet.savedWrongType', { name: row.object_type_name ?? row.name }));
          return;
        }
        setSavedRowTypeId(row.object_type_id);
        setSaved(row);
        setSaveName(row.name);
        setSaveShared(row.visibility === 'shared');
        /* One write: conditions, sort, charts and columns are one arrival. Two `setSearchParams` calls both start
           from the same snapshot, so the second discards the first — which opened explorations with the type's
           built-in charts and every column. */
        const charts = (row.layout?.charts as ChartSpec[] | undefined) ?? [];
        const columns = layoutColumns(row.layout);
        const view = layoutPerspective(row.layout);
        if (view) setDefaultPerspective(view);
        columnLayout.seed(row.layout);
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
            /* The baseline is part of the view; a link that already names one is the reader's. */
            const storedCompare = row.layout?.compare;
            if (typeof storedCompare === 'string' && !params.get('vs')) {
              params.set('vs', storedCompare);
            }
            seedMissing(params, charts, columns, view);
            return params;
          },
          { replace: true }
        );
      })
      .catch(() => toast.error(t('objectSet.savedLoadFailed')));
    return () => {
      cancelled = true;
    };
  }, [pathTypeId, savedId, setSearchParams, t]);

  const resolvedColumns = useResolvedColumns(links, typeId);

  const { properties, options: chartOptions, filterOptions, optionLabels, chartProperties, addable } =
    useChartCatalog({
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

  /* The chosen order is the order. `cols` absent is "not chosen yet", which makes the type's properties the default. */
  const visibleColumns = useMemo(() => {
    if (storedColumns === null) return properties.map((property) => property.name);
    const known = new Set(properties.map((property) => property.name));
    return storedColumns.filter((name) => known.has(name));
  }, [properties, storedColumns]);


  const charts = useChartBoardActions({ specs, setSpecs: setChartSpecs, filters, setFilters, allSaved, saved, typeId });

  /* What the link menu offers: every link touching this type, pointing at the object on the other side. */
  const followLinks = useMemo(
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

  /* Following a link keeps the caller's conditions by moving them one hop out; a set already across a link cannot be
     expressed on the other side without a second hop, so it is refused rather than widened. */
  const canFollow = filters.every((filter) => !filter.startsWith('@'));
  const followLinkTo = (targetTypeId: string, linkName: string) => {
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
    perspective,
    widths: columnLayout.widths,
    frozen: columnLayout.frozen,
    wrap: columnLayout.wrap,
    sorts: parseSortList(sort).map((term) => ({ prop: term.prop, desc: term.desc })),
    /* A comparison view is a view: saving one and reopening it with no baseline is a different view. */
    compare: compareTarget || undefined,
  }), [columnLayout, compareTarget, perspective, specs, sort, visibleColumns]);
  const dirty = hasUnsavedLayout(saved, currentLayout());
  const compareBlocked = specs.every((spec) => isComparableMetric(spec.metric)) ? null : t('objectSet.compareNeedsSummable');
  const setCompare = (next: string) => updateParams((params) => (next ? params.set('vs', next) : params.delete('vs')));

  const layoutSaver = useLayoutSaving({
    typeId,
    buildLayout: currentLayout,
    onChoices: setLayoutChoices,
    onReset: () => setChartSpecs(null),
  });

  /* One write, three modes: update the row on screen, create a new one, or keep this state as a copy of it. */
  const persist = async (mode: 'update' | 'create' | 'copy') => {
    if (!typeId || !saveName.trim()) return;
    setSaving(true);
    try {
      const row = await saveExploration({
        mode,
        typeId,
        saved,
        name: saveName.trim(),
        shared: saveShared,
        filters,
        layout: currentLayout(),
        copySuffix: t('objectSet.copySuffix'),
      });
      setSaved(row);
      setSavedRowTypeId(row.object_type_id);
      /* A new row is a new address: one subject, and a link that survives having its query string stripped. */
      if (mode !== 'update') navigate(savedExplorationPath(row.id), { replace: true });
      setSaveOpen(false);
      toast.success(t(mode === 'update' ? 'objectSet.savedUpdated' : 'objectSet.savedCreated'));
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : t('objectSet.savedFailed'));
    } finally {
      setSaving(false);
    }
  };

  const action = useObjectSetAction(({ name, succeeded }) => {
    outcome.capture(name, succeeded);
    setSelected(new Set());
    void rows.load();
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


  if (loading) return <Loading label={t('objectSet.typeLoading')} page />;
  if (!objectType) return <EmptyState title={t('objectSet.typeMissing')} />;

  return (
    <ListPage
      className="object-exploration"
      back={
        <Link className="ds-entity-view__back" to="/object-explorer/explorations">
          <ArrowLeft size={16} aria-hidden />
          {t('objects.title')}
        </Link>
      }
      title={saved ? saved.name : objectType.name}
      titleAdornment={<CopyLinkButton />}
      /* A saved exploration's title is its own name, so the type it is built on has to be said somewhere. */
      subtitle={
        saved
          ? [objectType.name, explorationSubtitle(objectType, total, t)].filter(Boolean).join(' · ')
          : explorationSubtitle(objectType, total, t)
      }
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
            seedLayout(parts.charts, parts.columns, parts.perspective);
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
          onPickAction={(picked) => action.openFor(picked, picked.per_object ? 'selection' : 'single')}
          onPickActionSet={(picked) => action.openFor(picked, 'set')}
          onCreateAction={(picked) => action.openFor(picked, 'single')}
          onOpenSave={() => {
            setSaveName(saved?.name ?? objectType.name);
            setSaveOpen(true);
          }}
          savingNew={Boolean(saved)}
          dirty={dirty}
        />
      }
    >
      <ExplorationControls
        search={search}
        onSearch={setSearch}
        followLinks={followLinks}
        canFollow={canFollow}
        followBlockedReason={t('objectSet.followNeedsPlainSet')}
        onFollowLink={followLinkTo}
        addable={addable}
        onAddChart={(prop) => setChartSpecs(addSpec(specs, { prop }))}
        perspective={perspective}
        onPerspective={setPerspective}
        compareLabel={compareSet?.label ?? null}
        compareChoices={charts.explorations}
        compareBlockedReason={compareBlocked}
        onCompare={setCompare}
        filters={filters}
        properties={properties}
        options={filterOptions}
        typeId={typeId}
        labels={optionLabels}
        onFilters={setFilters}
        rowsError={rows.error}
      />

      {perspective === 'explore' ? (
        <ExplorationExploreView
          typeId={typeId}
          search={search}
          filters={filters}
          total={total}
          specs={specs}
          chartsReady={Boolean(objectType)}
          chartOptions={chartOptions}
          compareSet={compareSet}
          outcome={outcome}
          charts={charts}
          instances={instances}
          properties={properties.filter((property) => visibleColumns.includes(property.name))}
          displayProperty={objectType.display_property ?? null}
          columnHeaders={table.columnHeaders}
          columnLabels={table.columnLabels}
          selected={selected}
          onToggle={toggleRow}
          previewSort={previewSort}
          onPreviewSort={setPreviewSort}
          onViewAll={() => setPerspective('results')}
          railOpen={railOpen}
          onToggleRail={() => setRailOpen(!railOpen)}
          onOpenObject={openRow}
        />
      ) : null}

      {/* Explore shapes the set; Results reads and acts on its rows. One at a time, each with the whole screen. */}
      {perspective !== 'results' ? null : (
        <ExplorationResultsView
          loading={rows.loading}
          instances={instances}
          rowsEmpty={t('objectSet.rowsEmpty')}
          header={{ total, properties, sort, onSort: toggleSort, baseline }}
          selection={{ ids: selected, onToggle: toggleRow, onToggleAll: toggleAllRows }}
          table={{ ...table, onInlineSubmit: submitInline }}
          paging={{ pageSize, onPageSize: setPageSize, onLoadMore: loadMore.next }}
          columns={visibleColumns}
          onColumns={setColumns}
          onOpenRow={openRow}
          columnLayout={columnLayout}
          onMoveColumn={(from, to) => setColumns(columnLayout.move(visibleColumns, from, to))}
        />
      )}

      <ExplorationActionDialog
        action={action}
        typeId={typeId}
        filters={filters}
        instances={instances}
        selected={selected}
        onOpenObject={(next) => openObject(next.typeId, next.objectId, 'link')}
        objectRef={objectRef}
        objectView={objectView}
        onCloseObject={() => updateParams((params) => params.delete('o'))}
        target={objectView.actionTarget}
        trail={objectView.trail}
        onBack={objectView.back}
        onRunOnObject={(picked) => {
          objectView.setActionTarget(objectRef?.objectId ?? null);
          action.openFor(picked, 'single');
        }}
      />

      <ObjectExplorationSaveDialog
        open={saveOpen}
        updating={Boolean(saved)}
        onSaveAsCopy={() => void persist('copy')}
        name={saveName}
        shared={saveShared}
        saving={saving}
        onName={setSaveName}
        onShared={setSaveShared}
        onClose={() => setSaveOpen(false)}
        onSave={() => void persist(saved ? 'update' : 'create')}
      />
    </ListPage>
  );
}