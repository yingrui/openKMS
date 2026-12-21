import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import ForceGraph2D, { type ForceGraphMethods } from 'react-force-graph-2d';
import { Box, ChevronLeft, ChevronRight, Crosshair, Expand, Link2, Maximize2, Minimize2, Play, RotateCcw, Sparkles, ZoomIn, ZoomOut } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchObjectTypes,
  fetchLinkTypes,
  executeCypherQuery,
  generateCypherFromQuestion,
  summarizeAnswer,
  type ObjectTypeResponse,
  type LinkTypeResponse,
  type CypherQueryResult,
} from '../../data/ontologyApi';
import { EmptyState } from '../../styles/design-system/EmptyState';
import { ResourceViewToggle } from '../../styles/design-system/ResourceViewToggle';
import { Loading } from '../../styles/design-system/Loading';
import { Pagination } from '../../styles/design-system/Pagination';
import { ExplorerMenu } from '../../components/ontology/ExplorerMenu';
import './ObjectExplorer.scss';
import { Spinner } from "../../styles/design-system";
import {
  buildCypher,
  resultToGraph,
  type GraphLink,
  type GraphNode,
} from './exploreCypher';

/** Default palette for object/link types (Neo4j Browser style) */
const DEFAULT_COLORS = [
  '#4f46e5', '#059669', '#dc2626', '#d97706', '#7c3aed', '#0d9488',
  '#be185d', '#2563eb', '#16a34a', '#ea580c',
];

function getDefaultColor(index: number): string {
  return DEFAULT_COLORS[index % DEFAULT_COLORS.length];
}

function linkTypeRowTitle(lt: LinkTypeResponse): string {
  const src = (lt.source_object_type_name ?? '').trim();
  const tgt = (lt.target_object_type_name ?? '').trim();
  return `${src} —[${lt.name}]→ ${tgt}`;
}

const DAG_LAYOUT_I18N_KEY: Record<string, string> = {
  '': 'layoutDefault',
  lr: 'layoutLr',
  rl: 'layoutRl',
  td: 'layoutTd',
  bu: 'layoutBu',
  radialout: 'layoutRadialOut',
  radialin: 'layoutRadialIn',
};

function formatCellValue(v: unknown, dash: string): string {
  if (v === null || v === undefined) return dash;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

type ObjectExplorerQueryTab = 'cypher' | 'natural';

const LIST_PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
const DEFAULT_LIST_PAGE_SIZE = 50;

function parseIdSet(raw: string | null): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function serializeIdSet(ids: Set<string>): string {
  return [...ids].sort().join(',');
}

export function ObjectExplorer() {
  const { t } = useTranslation('objectExplorer');
  const [searchParams, setSearchParams] = useSearchParams();
  const urlHydratedRef = useRef(false);
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeResponse[]>([]);
  const [selectedObjectTypeIds, setSelectedObjectTypeIds] = useState<Set<string>>(new Set());
  const [selectedLinkTypeIds, setSelectedLinkTypeIds] = useState<Set<string>>(new Set());
  const [userQuestion, setUserQuestion] = useState('');
  const [mockedAnswer, setMockedAnswer] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [answerExpanded, setAnswerExpanded] = useState(false);
  const [queryTab, setQueryTab] = useState<ObjectExplorerQueryTab>('cypher');
  const [loading, setLoading] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<CypherQueryResult | null>(null);
  const [listPage, setListPage] = useState(0);
  const [listPageSize, setListPageSize] = useState(DEFAULT_LIST_PAGE_SIZE);
  const [resultView, setResultView] = useState<'list' | 'graph'>('list');
  const [stylePanelOpen, setStylePanelOpen] = useState(false);
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const [dagLayoutMode, setDagLayoutMode] = useState<'' | 'lr' | 'rl' | 'td' | 'bu' | 'radialout' | 'radialin'>('');
  const [objectTypeColors, setObjectTypeColors] = useState<Record<string, string>>({});
  const [linkTypeColors, setLinkTypeColors] = useState<Record<string, string>>({});

  const getObjectTypeColor = useCallback(
    (objectTypeId: string, index: number) =>
      objectTypeColors[objectTypeId] ?? getDefaultColor(index),
    [objectTypeColors]
  );
  const getLinkTypeColor = useCallback(
    (linkTypeId: string, index: number) =>
      linkTypeColors[linkTypeId] ?? getDefaultColor(index),
    [linkTypeColors]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [objRes, linkRes] = await Promise.all([
        fetchObjectTypes({ countFromNeo4j: true, includeHidden: true }),
        fetchLinkTypes({ countFromNeo4j: true }),
      ]);
      setObjectTypes(objRes.items);
      setLinkTypes(linkRes.items);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('toastLoadTypesFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setListPage(0);
  }, [result, listPageSize]);

  // Restore selection / tab / question / result view from the URL once types are loaded.
  useEffect(() => {
    if (loading || urlHydratedRef.current) return;
    urlHydratedRef.current = true;
    const knownObjects = new Set(objectTypes.map((o) => o.id));
    const knownLinks = new Set(linkTypes.map((l) => l.id));
    const types = [...parseIdSet(searchParams.get('types'))].filter((id) => knownObjects.has(id));
    const links = [...parseIdSet(searchParams.get('links'))].filter((id) => knownLinks.has(id));
    if (types.length) setSelectedObjectTypeIds(new Set(types));
    if (links.length) setSelectedLinkTypeIds(new Set(links));
    const tab = searchParams.get('tab');
    if (tab === 'cypher' || tab === 'natural') setQueryTab(tab);
    const view = searchParams.get('view');
    if (view === 'list' || view === 'graph') setResultView(view);
    const q = searchParams.get('q');
    if (q) setUserQuestion(q);
  }, [loading, objectTypes, linkTypes, searchParams]);

  useEffect(() => {
    if (!urlHydratedRef.current || loading) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        const types = serializeIdSet(selectedObjectTypeIds);
        const links = serializeIdSet(selectedLinkTypeIds);
        if (types) next.set('types', types);
        else next.delete('types');
        if (links) next.set('links', links);
        else next.delete('links');
        if (queryTab === 'cypher') next.delete('tab');
        else next.set('tab', queryTab);
        if (resultView === 'list') next.delete('view');
        else next.set('view', resultView);
        const q = userQuestion.trim();
        if (q) next.set('q', q);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );
  }, [
    loading,
    selectedObjectTypeIds,
    selectedLinkTypeIds,
    queryTab,
    resultView,
    userQuestion,
    setSearchParams,
  ]);

  const selectedObjects = useMemo(
    () => objectTypes.filter((t) => selectedObjectTypeIds.has(t.id)),
    [objectTypes, selectedObjectTypeIds]
  );
  const selectedLinks = useMemo(
    () => linkTypes.filter((t) => selectedLinkTypeIds.has(t.id)),
    [linkTypes, selectedLinkTypeIds]
  );
  /** The Cypher the current selection describes; the editor shows an edit of it when there is one. */
  const generatedCypher = useMemo(
    () => buildCypher(selectedObjects, selectedLinks, objectTypes),
    [selectedObjects, selectedLinks, objectTypes]
  );
  const [cypherDraft, setCypherDraft] = useState<string | null>(null);
  // A new selection replaces whatever was typed, during render (no effect + state round trip).
  const [prevGeneratedCypher, setPrevGeneratedCypher] = useState(generatedCypher);
  if (prevGeneratedCypher !== generatedCypher) {
    setPrevGeneratedCypher(generatedCypher);
    setCypherDraft(null);
  }
  const cypherInput = cypherDraft ?? generatedCypher;

  const toggleObjectType = (id: string) => {
    setSelectedObjectTypeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleLinkType = (id: string) => {
    setSelectedLinkTypeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const graphData = useMemo(() => {
    if (!result || result.rows.length === 0) return null;
    return resultToGraph(result, objectTypes, linkTypes, t('nodeFallback'));
  }, [result, objectTypes, linkTypes, t]);

  const listPagedRows = useMemo(() => {
    if (!result) return [];
    const start = listPage * listPageSize;
    return result.rows.slice(start, start + listPageSize);
  }, [result, listPage, listPageSize]);

  /* A canvas cannot resolve `var(--…)`: whatever string is handed to it either parses as a colour or does not.
     So the theme's values are read once and re-read when `data-theme` changes, instead of hardcoding a light
     background that stays light in dark mode. */
  const canvasColors = useCallback(() => {
    const style = getComputedStyle(document.documentElement);
    const read = (name: string, fallback: string) =>
      style.getPropertyValue(name).trim() || fallback;
    return {
      background: read('--color-bg-elevated', '#ffffff'),
      nodeFill: read('--color-bg-elevated', '#ffffff'),
      text: read('--color-text', '#0f172a'),
    };
  }, []);
  const [canvasTheme, setCanvasTheme] = useState(canvasColors);
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setCanvasTheme(canvasColors());
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    sync();
    return () => observer.disconnect();
  }, [canvasColors]);

  const graphRef = useRef<ForceGraphMethods<GraphNode, GraphLink>>(undefined);
  const graphContainerRef = useRef<HTMLDivElement>(null);
  const [graphSize, setGraphSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = graphContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        setGraphSize({ width: Math.round(width), height: Math.round(height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
    // `result` too: the container only mounts once there are rows, so opening in graph view (?view=graph) and
    // executing left the canvas sized to the window — its nodes drawn below the visible box.
  }, [resultView, canvasFullscreen, result]);

  useEffect(() => {
    const g = graphRef.current;
    if (g && graphData) {
      const charge = g.d3Force('charge');
      if (charge && typeof charge.strength === 'function') {
        charge.strength(dagLayoutMode ? -500 : -400);
      }
      const link = g.d3Force('link');
      if (link && typeof link.distance === 'function') {
        link.distance(dagLayoutMode ? 150 : 80);
      }
    }
  }, [graphData, resultView, dagLayoutMode]);

  // ESC closes any expanded overlay (answer card or graph fullscreen)
  useEffect(() => {
    if (!answerExpanded && !canvasFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (answerExpanded) setAnswerExpanded(false);
        if (canvasFullscreen) setCanvasFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answerExpanded, canvasFullscreen]);

  const handleExecute = async () => {
    const query = cypherInput.trim();
    if (!query) {
      toast.error(t('toastQueryEmpty'));
      return;
    }
    setExecuting(true);
    setResult(null);
    try {
      const data = await executeCypherQuery(query);
      setResult(data);
      toast.success(t('toastReturnedRows', { count: data.rows.length }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('toastQueryFailed'));
    } finally {
      setExecuting(false);
    }
  };

  /**
   * Real text-to-Cypher pipeline:
   *   1. POST /api/ontology/text-to-cypher  -> LLM generates Cypher from the user question + ontology schema.
   *   2. POST /api/ontology/explore         -> run the Cypher against Neo4j.
   *   3. POST /api/ontology/answer          -> LLM summarises the rows into a final NL answer.
   * Fails are surfaced as toasts; partial successes still show whatever's available.
   */
  const handleAskQuestion = async () => {
    const q = userQuestion.trim();
    if (!q) {
      toast.error(t('toastQuestionEmpty'));
      return;
    }
    setGenerating(true);
    setMockedAnswer(null);
    setResult(null);
    setCypherDraft('');

    let cypher = '';
    try {
      const gen = await generateCypherFromQuestion(q);
      cypher = (gen.cypher || '').trim();
      if (!cypher) {
        toast.error(gen.explanation || 'Could not generate Cypher for this question');
        return;
      }
      setCypherDraft(cypher);
    } catch (e) {
      toast.error(e instanceof Error ? `Cypher gen failed: ${e.message}` : 'Cypher gen failed');
      return;
    } finally {
      setGenerating(false);
    }

    setExecuting(true);
    let data: CypherQueryResult | null = null;
    try {
      data = await executeCypherQuery(cypher);
      setResult(data);
      setResultView('graph');
      toast.success(`Generated Cypher → ${data.rows.length} rows`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Query failed');
      return;
    } finally {
      setExecuting(false);
    }

    // Summarise answer (best-effort — graph + cypher already shown)
    try {
      const ans = await summarizeAnswer({
        question: q,
        cypher,
        columns: data.columns,
        rows: data.rows,
      });
      setMockedAnswer(ans.answer || '(LLM returned an empty answer.)');
    } catch (e) {
      setMockedAnswer(
        `(Answer summarisation failed: ${e instanceof Error ? e.message : 'unknown'}. ` +
          `Look at the graph / list view above.)`
      );
    }
  };

  return (
    <div className="object-explorer">
      <div className="object-explorer-menubar">
        <ExplorerMenu />
      </div>
      <div className="object-explorer-layout">
        <aside className="object-explorer-sidebar">
          <h3 className="object-explorer-sidebar-title">{t('objectTypesHeading')}</h3>
          {loading ? (
            <Loading label={t('loadingSidebar')} />
          ) : (
            <ul className="object-explorer-type-list">
              {objectTypes.map((ot) => (
                <li key={ot.id} className="object-explorer-type-item">
                  <label className="object-explorer-type-row">
                    <input
                      type="checkbox"
                      checked={selectedObjectTypeIds.has(ot.id)}
                      onChange={() => toggleObjectType(ot.id)}
                      className="object-explorer-type-checkbox"
                    />
                    <Box size={16} aria-hidden />
                    <span className="object-explorer-type-label">{ot.name}</span>
                    <span className="object-explorer-type-count">{ot.instance_count}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <h3 className="object-explorer-sidebar-title">{t('linkTypesHeading')}</h3>
          {loading ? null : (
            <ul className="object-explorer-type-list">
              {linkTypes.map((lt) => (
                <li key={lt.id} className="object-explorer-type-item">
                  <label className="object-explorer-type-row">
                    <input
                      type="checkbox"
                      checked={selectedLinkTypeIds.has(lt.id)}
                      onChange={() => toggleLinkType(lt.id)}
                      className="object-explorer-type-checkbox"
                    />
                    <Link2 size={16} aria-hidden />
                    <span className="object-explorer-type-label object-explorer-type-label--link" title={linkTypeRowTitle(lt)}>
                      {linkTypeRowTitle(lt)}
                    </span>
                    <span className="object-explorer-type-count">{lt.link_count}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <main className="object-explorer-main">
          <div className="object-explorer-workspace">
            <div className="object-explorer-query-stack">
              <div className="object-explorer-search-bar">
                <div className="object-explorer-query-tabs-row">
                  <div className="object-explorer-query-tabs" role="tablist" aria-label={t('queryTabsAria')}>
                    <button
                      type="button"
                      role="tab"
                      id="object-explorer-tab-cypher"
                      aria-selected={queryTab === 'cypher'}
                      aria-controls="object-explorer-panel-cypher"
                      className={`object-explorer-query-tab${queryTab === 'cypher' ? ' object-explorer-query-tab--active' : ''}`}
                      onClick={() => setQueryTab('cypher')}
                    >
                      {t('tabCypher')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      id="object-explorer-tab-natural"
                      aria-selected={queryTab === 'natural'}
                      aria-controls="object-explorer-panel-natural"
                      className={`object-explorer-query-tab${queryTab === 'natural' ? ' object-explorer-query-tab--active' : ''}`}
                      onClick={() => setQueryTab('natural')}
                    >
                      {t('tabNatural')}
                    </button>
                  </div>
                </div>
                <div
                  id="object-explorer-panel-cypher"
                  role="tabpanel"
                  aria-labelledby="object-explorer-tab-cypher"
                  hidden={queryTab !== 'cypher'}
                  className="object-explorer-query-panel"
                >
                  <div className="object-explorer-cypher-wrap">
                    <textarea
                      id="object-explorer-cypher"
                      className="ds-control ds-control--mono object-explorer-cypher-input"
                      value={cypherInput}
                      onChange={(e) => setCypherDraft(e.target.value)}
                      placeholder={t('cypherPlaceholder')}
                      aria-label={t('cypherLabel')}
                      rows={2}
                      spellCheck={false}
                    />
                  </div>
                  <div className="object-explorer-query-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm object-explorer-query-run-btn"
                      onClick={handleExecute}
                      disabled={executing || !cypherInput.trim()}
                    >
                      {executing ? (
                        <>
                          <Spinner size={16} />
                          {t('running')}
                        </>
                      ) : (
                        <>
                          <Play size={16} aria-hidden />
                          {t('execute')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div
                  id="object-explorer-panel-natural"
                  role="tabpanel"
                  aria-labelledby="object-explorer-tab-natural"
                  hidden={queryTab !== 'natural'}
                  className="object-explorer-query-panel"
                >
                  <div className="object-explorer-userq-body">
                    <textarea
                      id="object-explorer-userq"
                      className="ds-control object-explorer-userq-input"
                      value={userQuestion}
                      onChange={(e) => setUserQuestion(e.target.value)}
                      placeholder={t('naturalPlaceholder')}
                      aria-label={t('tabNatural')}
                      rows={2}
                    />
                  </div>
                  <div className="object-explorer-query-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm object-explorer-query-run-btn"
                      onClick={() => void handleAskQuestion()}
                      disabled={generating || executing || !userQuestion.trim()}
                      title={t('generateAndRunTitle')}
                    >
                      {generating ? (
                        <>
                          <Spinner size={16} />
                          {t('generatingCypher')}
                        </>
                      ) : (
                        <>
                          <Sparkles size={16} aria-hidden />
                          {t('generateAndRun')}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <div
              className={`object-explorer-results${
                result && result.rows.length > 0 && resultView === 'graph'
                  ? ' object-explorer-results--graph'
                  : ''
              }`}
            >
            {mockedAnswer && (
              <div
                className={`object-explorer-answer-card${answerExpanded ? ' object-explorer-answer-card-fullscreen' : ''}`}
                role={answerExpanded ? 'dialog' : undefined}
                aria-modal={answerExpanded || undefined}
              >
                <div className="object-explorer-answer-header">
                  <Sparkles size={16} aria-hidden />
                  <span>Final Answer (grounded in graph)</span>
                  <button
                    type="button"
                    className="object-explorer-answer-maximize"
                    onClick={() => setAnswerExpanded((v) => !v)}
                    title={answerExpanded ? 'Restore (Esc)' : 'Maximize'}
                    aria-label={answerExpanded ? 'Restore' : 'Maximize'}
                  >
                    {answerExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                </div>
                <div className="object-explorer-answer-body">{mockedAnswer}</div>
              </div>
            )}
            {result === null ? (
              <p className="object-explorer-results-placeholder">{t('resultsPlaceholder')}</p>
            ) : result.rows.length === 0 ? (
              <EmptyState title={t('noRows')} />
            ) : (
              <>
                <div className="object-explorer-view-toggle">
                  {/* Two ways to read the same set: its rows, or its relationships. The shared toggle, not a local copy. */}
                  <ResourceViewToggle
                    modes={['list', 'graph'] as const}
                    value={resultView}
                    onChange={setResultView}
                    labels={{ list: t('listView'), graph: t('graphView') }}
                  />
                  {resultView === 'graph' && (
                    <button
                      type="button"
                      className="ds-view-toggle__btn object-explorer-view-btn-icon"
                      onClick={() => setCanvasFullscreen((v) => !v)}
                      title={canvasFullscreen ? 'Exit fullscreen (Esc)' : 'Maximize graph'}
                      aria-label={canvasFullscreen ? 'Exit fullscreen' : 'Maximize graph'}
                    >
                      {canvasFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                    </button>
                  )}
                  <span
                    className={`object-explorer-result-count${
                      result.truncated ? ' object-explorer-result-count--truncated' : ''
                    }`}
                    role="status"
                  >
                    {result.truncated
                      ? t('resultTruncated', { count: result.rows.length })
                      : t('resultCount', { count: result.rows.length })}
                  </span>
                </div>
                {resultView === 'list' ? (
                  <>
                    <div className="ds-table-wrap">
                      <table className="ds-table">
                        <thead>
                          <tr>
                            {result.columns.map((col) => (
                              <th key={col}>{col}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {listPagedRows.map((row, i) => (
                            <tr key={listPage * listPageSize + i}>
                              {result.columns.map((col) => (
                                <td key={col}>
                                  {typeof row[col] === 'object' && row[col] !== null ? (
                                    <pre className="object-explorer-cell-json">
                                      {JSON.stringify(row[col], null, 2)}
                                    </pre>
                                  ) : (
                                    formatCellValue(row[col], t('dash'))
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Pagination
                      total={result.rows.length}
                      page={listPage}
                      pageSize={listPageSize}
                      pageSizeOptions={LIST_PAGE_SIZE_OPTIONS}
                      onPageChange={setListPage}
                      onPageSizeChange={(size) => {
                        setListPageSize(size);
                        setListPage(0);
                      }}
                    />
                  </>
                ) : graphData ? (
                  <div
                    ref={graphContainerRef}
                    className={`object-explorer-graph ${canvasFullscreen ? 'object-explorer-graph-fullscreen' : ''}`}
                  >
                    <div className="ds-graph-layout-controls">
                      {/* ds-control-exempt: compact `.ds-graph-layout-select`: a toolbar control, not a form field */}
                      <select
                        className="ds-graph-layout-select"
                        value={dagLayoutMode}
                        onChange={(e) =>
                          setDagLayoutMode(
                            e.target.value as '' | 'lr' | 'rl' | 'td' | 'bu' | 'radialout' | 'radialin'
                          )
                        }
                        title={t('layoutMode')}
                        aria-label={t('layoutMode')}
                      >
                        <option value="">{t('layoutDefault')}</option>
                        <option value="lr">{t('layoutLr')}</option>
                        <option value="rl">{t('layoutRl')}</option>
                        <option value="td">{t('layoutTd')}</option>
                        <option value="bu">{t('layoutBu')}</option>
                        <option value="radialout">{t('layoutRadialOut')}</option>
                        <option value="radialin">{t('layoutRadialIn')}</option>
                      </select>
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => {
                          const g = graphRef.current;
                          if (g && typeof g.d3ReheatSimulation === 'function') g.d3ReheatSimulation();
                        }}
                        title={t('reheatLayout')}
                        aria-label={t('reheatLayout')}
                      >
                        <RotateCcw size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => {
                          const g = graphRef.current;
                          if (g && typeof g.centerAt === 'function') g.centerAt(0, 0, 200);
                        }}
                        title={t('centerView')}
                        aria-label={t('centerView')}
                      >
                        <Crosshair size={16} aria-hidden />
                      </button>
                    </div>
                    <div className="ds-graph-controls">
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => {
                          const g = graphRef.current;
                          if (g && typeof g.zoom === 'function') {
                            const s = g.zoom();
                            g.zoom(s * 1.3, 200);
                          }
                        }}
                        title={t('zoomIn')}
                        aria-label={t('zoomIn')}
                      >
                        <ZoomIn size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => {
                          const g = graphRef.current;
                          if (g && typeof g.zoom === 'function') {
                            const s = g.zoom();
                            g.zoom(s / 1.3, 200);
                          }
                        }}
                        title={t('zoomOut')}
                        aria-label={t('zoomOut')}
                      >
                        <ZoomOut size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => {
                          const g = graphRef.current;
                          if (g && typeof g.zoomToFit === 'function') g.zoomToFit(200, 50);
                        }}
                        title={t('zoomToFit')}
                        aria-label={t('zoomToFit')}
                      >
                        <Expand size={16} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="ds-graph-control-btn"
                        onClick={() => setCanvasFullscreen((v) => !v)}
                        title={canvasFullscreen ? t('exitFullscreen') : t('fullscreen')}
                        aria-label={canvasFullscreen ? t('exitFullscreen') : t('fullscreen')}
                      >
                        {canvasFullscreen ? (
                          <Minimize2 size={16} aria-hidden />
                        ) : (
                          <Maximize2 size={16} aria-hidden />
                        )}
                      </button>
                    </div>
                    <div className={`object-explorer-style-panel ${stylePanelOpen ? 'open' : ''}`}>
                      <button
                        type="button"
                        className="object-explorer-style-panel-toggle-btn"
                        onClick={() => setStylePanelOpen((v) => !v)}
                        title={stylePanelOpen ? t('collapseStylePanel') : t('expandStylePanel')}
                        aria-expanded={stylePanelOpen}
                      >
                        {stylePanelOpen ? (
                          <ChevronLeft size={16} aria-hidden />
                        ) : (
                          <ChevronRight size={16} aria-hidden />
                        )}
                      </button>
                      {stylePanelOpen && (
                        <div className="object-explorer-style-panel-content">
                          <h3 className="object-explorer-sidebar-title">{t('nodeColors')}</h3>
                          <ul className="object-explorer-style-list">
                            {objectTypes.map((ot, idx) => (
                              <li key={ot.id} className="object-explorer-style-item">
                                <input
                                  type="color"
                                  value={objectTypeColors[ot.id] ?? getDefaultColor(idx)}
                                  onChange={(e) =>
                                    setObjectTypeColors((prev) => ({ ...prev, [ot.id]: e.target.value }))
                                  }
                                  className="object-explorer-color-input"
                                  aria-label={t('colorForName', { name: ot.name })}
                                />
                                <span className="object-explorer-style-label" title={ot.name}>
                                  {ot.name}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <h3 className="object-explorer-sidebar-title">{t('linkColors')}</h3>
                          <ul className="object-explorer-style-list">
                            {linkTypes.map((lt, idx) => (
                              <li key={lt.id} className="object-explorer-style-item">
                                <input
                                  type="color"
                                  value={linkTypeColors[lt.id] ?? getDefaultColor(idx)}
                                  onChange={(e) =>
                                    setLinkTypeColors((prev) => ({ ...prev, [lt.id]: e.target.value }))
                                  }
                                  className="object-explorer-color-input"
                                  aria-label={t('colorForName', { name: lt.name })}
                                />
                                <span className="object-explorer-style-label" title={lt.name}>
                                  {lt.source_object_type_name} → {lt.name} → {lt.target_object_type_name}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    <ForceGraph2D
                      ref={graphRef}
                      graphData={graphData}
                      width={graphSize.width || undefined}
                      height={graphSize.height || undefined}
                      dagMode={dagLayoutMode || undefined}
                      dagLevelDistance={dagLayoutMode ? 150 : undefined}
                      onDagError={
                        dagLayoutMode
                          ? (loopIds) =>
                              toast.warning(
                                t('toastDagWarning', {
                                  mode: t(DAG_LAYOUT_I18N_KEY[dagLayoutMode] ?? 'layoutDefault'),
                                  nodes: `${loopIds?.slice(0, 3).join(', ')}${(loopIds?.length ?? 0) > 3 ? '...' : ''}`,
                                }),
                              )
                          : undefined
                      }
                      onEngineStop={() => {
                        const g = graphRef.current;
                        if (g && typeof g.zoomToFit === 'function') g.zoomToFit(400, 50);
                      }}
                      nodeLabel={(n) =>
                        (n as { name?: string }).name ?? (n as { id?: string }).id ?? t('nodeFallback')
                      }
                      nodeCanvasObject={(node, ctx, globalScale) => {
                        const n = node as GraphNode & { x?: number; y?: number };
                        const label = (n.name ?? n.id ?? t('nodeFallback')).slice(0, 24);
                        const fontSize = Math.max(10, 12 / globalScale);
                        ctx.font = `${fontSize}px system-ui, sans-serif`;
                        const textWidth = ctx.measureText(label).width;
                        const w = textWidth + 10;
                        const h = fontSize + 8;
                        const x = (n.x ?? 0) - w / 2;
                        const y = (n.y ?? 0) - h / 2;
                        const objIdx = n.objectTypeId ? objectTypes.findIndex((t) => t.id === n.objectTypeId) : 0;
                        const strokeColor = n.objectTypeId
                          ? getObjectTypeColor(n.objectTypeId, objIdx >= 0 ? objIdx : 0)
                          : '#6366f1';
                        ctx.fillStyle = canvasTheme.nodeFill;
                        ctx.strokeStyle = strokeColor;
                        ctx.lineWidth = 1.5 / globalScale;
                        ctx.beginPath();
                        if (typeof ctx.roundRect === 'function') {
                          ctx.roundRect(x, y, w, h, 4);
                        } else {
                          ctx.rect(x, y, w, h);
                        }
                        ctx.fill();
                        ctx.stroke();
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillStyle = canvasTheme.text;
                        ctx.fillText(label, n.x ?? 0, n.y ?? 0);
                      }}
                      linkColor={(link) => {
                        const l = link as GraphLink;
                        const idx = l.linkTypeId ? linkTypes.findIndex((t) => t.id === l.linkTypeId) : 0;
                        return l.linkTypeId
                          ? getLinkTypeColor(l.linkTypeId, idx >= 0 ? idx : 0)
                          : 'rgba(100,100,100,0.6)';
                      }}
                      linkCanvasObjectMode={() => 'after'}
                      linkCanvasObject={(link, ctx, globalScale) => {
                        const l = link as GraphLink & {
                          source?: unknown;
                          target?: unknown;
                        };
                        if (!l.label) return;
                        const source = l.source as { x?: number; y?: number } | null;
                        const target = l.target as { x?: number; y?: number } | null;
                        if (!source || !target || typeof source !== 'object' || typeof target !== 'object') return;
                        const x = ((source.x ?? 0) + (target.x ?? 0)) / 2;
                        const y = ((source.y ?? 0) + (target.y ?? 0)) / 2;
                        const fontSize = Math.max(8, 10 / globalScale);
                        ctx.font = `${fontSize}px system-ui, sans-serif`;
                        ctx.textAlign = 'center';
                        ctx.textBaseline = 'middle';
                        ctx.fillStyle = canvasTheme.text;
                        ctx.fillText(l.label.slice(0, 20), x, y);
                      }}
                      linkDirectionalArrowLength={6}
                      linkDirectionalArrowRelPos={1}
                      linkCurvature={0.15}
                      backgroundColor={canvasTheme.background}
                    />
                  </div>
                ) : (
                  <EmptyState title={t('noGraphData')} />
                )}
              </>
            )}
          </div>
          </div>
        </main>
      </div>
    </div>
  );
}
