import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { ForceGraphMethods } from 'react-force-graph-2d';
import {
  fetchLinkTypes,
  fetchObject,
  fetchObjectInstances,
  fetchObjectLinks,
  fetchObjectTypes,
  type LinkTypeResponse,
  type ObjectLinkGroup,
  type ObjectTypeResponse,
} from '../../../data/ontologyApi';
import { ExplorerMenu } from '../../../components/ontology/ExplorerMenu';
import { fetchLinksBetween, fetchObjectPath, type WalkResponse } from '../../../data/objectPathApi';
import { AddObjectDialog } from './AddObjectDialog';
import { GraphCanvas, type CanvasLayout } from './GraphCanvas';
import { fitGraph } from './graphView';
import { GraphLeftPanel, type RecentObject } from './GraphLeftPanel';
import { GraphToolbar } from './GraphToolbar';
import { SearchAroundPanel } from './SearchAroundPanel';
import {
  EMPTY_GRAPH,
  addNeighbourGroup,
  addNode,
  edgeKey,
  linkGroupKey,
  nodeKey,
  objectLabel,
  removeNodes,
  type GraphNodeRecord,
  type GraphSnapshot,
} from './objectGraphModel';
import './ObjectGraphBrowser.scss';

const TYPE_COLORS = [
  '#4f46e5', '#059669', '#dc2626', '#d97706', '#7c3aed', '#0d9488',
  '#be185d', '#2563eb', '#16a34a', '#ea580c',
];
const RECENT_KEY = 'openkms.objectGraph.recent';
const RECENT_LIMIT = 8;
const HISTORY_LIMIT = 50;
/** Neighbours added per "expand" click — the menu shows the total, the canvas takes a page. */
const EXPAND_PAGE = 25;
/** Neighbours per relation for "All linked objects". */
const EXPAND_ALL_PAGE = 10;

function readRecent(): RecentObject[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as RecentObject[]).slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

/**
 * Object instances on a canvas, built by walking links from what is there.
 *
 * Selecting a node opens its properties and, from the toolbar, the relations it has — each with a count, so the
 * reader decides whether to expand 3 neighbours or 1,620. Nothing here writes to the ontology.
 */
export function ObjectGraphBrowser() {
  const { t } = useTranslation('objectExplorer');
  const [objectTypes, setObjectTypes] = useState<ObjectTypeResponse[]>([]);
  const [linkTypes, setLinkTypes] = useState<LinkTypeResponse[]>([]);
  const [graph, setGraph] = useState<GraphSnapshot>(EMPTY_GRAPH);
  const [past, setPast] = useState<GraphSnapshot[]>([]);
  const [future, setFuture] = useState<GraphSnapshot[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tab, setTab] = useState<'layers' | 'selection'>('layers');
  const [layout, setLayout] = useState<CanvasLayout>('');
  const [groupsFor, setGroupsFor] = useState<{ key: string; items: ObjectLinkGroup[] } | null>(null);
  const [expanded, setExpanded] = useState<Record<string, number>>({});
  const [recent, setRecent] = useState<RecentObject[]>(readRecent);
  const [addOpen, setAddOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelTarget, setPanelTarget] = useState<{
    from: { typeId: string; objectId: string; typeName: string; label: string };
    group: ObjectLinkGroup;
    groups: ObjectLinkGroup[];
  } | null>(null);
  const graphRef = useRef<ForceGraphMethods | undefined>(undefined);

  /* The latest snapshot, for handlers that run after an await. */
  const graphStateRef = useRef(graph);
  useEffect(() => {
    graphStateRef.current = graph;
  }, [graph]);

  useEffect(() => {
    fetchObjectTypes({ countFromNeo4j: true, includeHidden: true })
      .then((res) => setObjectTypes(res.items))
      .catch((e) => toast.error(e instanceof Error ? e.message : t('toastLoadTypesFailed')));
    fetchLinkTypes({ countFromNeo4j: false })
      .then((res) => setLinkTypes(res.items))
      .catch(() => setLinkTypes([]));
  }, [t]);

  const typeById = useMemo(
    () => new Map(objectTypes.map((type) => [type.id, type])),
    [objectTypes]
  );

  const colorForType = useCallback(
    (typeId: string) => {
      const index = objectTypes.findIndex((type) => type.id === typeId);
      return TYPE_COLORS[(index < 0 ? 0 : index) % TYPE_COLORS.length];
    },
    [objectTypes]
  );

  const commit = useCallback((next: GraphSnapshot) => {
    const current = graphStateRef.current;
    if (next === current) return;
    setPast((p) => [...p, current].slice(-HISTORY_LIMIT));
    setFuture([]);
    graphStateRef.current = next;
    setGraph(next);
  }, []);

  const remember = useCallback((entry: RecentObject) => {
    setRecent((prev) => {
      const next = [
        entry,
        ...prev.filter((e) => !(e.typeId === entry.typeId && e.objectId === entry.objectId)),
      ].slice(0, RECENT_LIMIT);
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {
        /* a full quota only loses the convenience list */
      }
      return next;
    });
  }, []);

  /**
   * Ask which of the objects already on the canvas link to each other, and add the missing edges.
   * `announce` is off when this runs by itself (after a type's instances are added) — no toast for the automatic pass.
   */
  const linkCanvas = useCallback(
    async (announce: boolean) => {
      const nodes = Object.values(graphStateRef.current.nodes);
      if (nodes.length < 2) return;
      try {
        const edges = await fetchLinksBetween(
          nodes.map((node) => ({ type_id: node.typeId, object_id: node.objectId }))
        );
        let nextEdges = { ...graphStateRef.current.edges };
        let added = 0;
        for (const edge of edges) {
          const source = nodeKey(edge.source.type_id, edge.source.object_id);
          const target = nodeKey(edge.target.type_id, edge.target.object_id);
          const key = edgeKey(edge.link_type_id, source, target);
          if (nextEdges[key]) continue;
          nextEdges = {
            ...nextEdges,
            [key]: { key, linkTypeId: edge.link_type_id, name: edge.name, source, target },
          };
          added += 1;
        }
        if (added > 0) commit({ nodes: graphStateRef.current.nodes, edges: nextEdges });
        if (announce) {
          toast.message(added > 0 ? t('graphLinksAdded', { count: added }) : t('graphLinksNone'));
        }
      } catch (e) {
        if (announce) toast.error(e instanceof Error ? e.message : t('graphExpandFailed'));
      }
    },
    [commit, t]
  );

  const addObject = useCallback(
    async (typeId: string, objectId: string) => {
      const key = nodeKey(typeId, objectId);
      if (graphStateRef.current.nodes[key]) {
        setSelected(new Set([key]));
        setTab('selection');
        return;
      }
      try {
        const object = await fetchObject(typeId, objectId);
        const type = typeById.get(typeId);
        const node: GraphNodeRecord = {
          key,
          typeId,
          objectId,
          label: objectLabel(object.data, type?.display_property, objectId),
          data: object.data,
        };
        commit(addNode(graphStateRef.current, node).graph);
        setSelected(new Set([key]));
        setTab('selection');
        remember({ typeId, objectId, label: node.label });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('graphLoadObjectFailed'));
      }
    },
    [commit, remember, t, typeById]
  );

  const addType = useCallback(
    async (typeId: string) => {
      try {
        const res = await fetchObjectInstances(typeId, { limit: 20 });
        const type = typeById.get(typeId);
        let next = graphStateRef.current;
        for (const row of res.items) {
          const objectId = row.id;
          next = addNode(next, {
            key: nodeKey(typeId, objectId),
            typeId,
            objectId,
            label: objectLabel(row.data, type?.display_property, objectId),
            data: row.data,
          }).graph;
        }
        commit(next);
        // A type's instances arrive as loose nodes; the links between them (a prevCycle chain, a parent tree) are
        // what makes the picture a graph, so draw them right away instead of waiting for a click.
        await linkCanvas(false);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('graphLoadObjectFailed'));
      }
    },
    [commit, linkCanvas, t, typeById]
  );

  const onSelectNode = useCallback((node: GraphNodeRecord, additive: boolean) => {
    setSelected((prev) => {
      if (!additive) return new Set([node.key]);
      const next = new Set(prev);
      if (next.has(node.key)) next.delete(node.key);
      else next.add(node.key);
      return next;
    });
    setTab('selection');
  }, []);

  const clearSelection = useCallback(() => {
    setSelected(new Set());
    setTab('layers');
  }, []);

  /* The single selected node's neighbour groups (with totals) — the Search Around menu reads them. */
  const selectedKey = selected.size === 1 ? [...selected][0] : null;
  const selectedNode = selectedKey ? graph.nodes[selectedKey] : undefined;
  useEffect(() => {
    if (!selectedKey) return;
    const node = graphStateRef.current.nodes[selectedKey];
    if (!node) return;
    let cancelled = false;
    fetchObjectLinks(node.typeId, node.objectId, { perLink: EXPAND_PAGE })
      .then((res) => {
        if (!cancelled) setGroupsFor({ key: selectedKey, items: res.items });
      })
      .catch(() => {
        if (!cancelled) setGroupsFor({ key: selectedKey, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedKey, graph]);
  const groups = groupsFor && groupsFor.key === selectedKey ? groupsFor.items : null;

  const expandedForSelected = useMemo(() => {
    if (!selectedKey) return {};
    const prefix = `${selectedKey}|`;
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(expanded)) {
      if (key.startsWith(prefix)) out[key.slice(prefix.length)] = value;
    }
    return out;
  }, [expanded, selectedKey]);

  const expandGroup = useCallback(
    async (group: ObjectLinkGroup, offset: number) => {
      if (!selectedKey) return;
      const node = graphStateRef.current.nodes[selectedKey];
      if (!node) return;
      try {
        const res = await fetchObjectLinks(node.typeId, node.objectId, {
          perLink: EXPAND_PAGE,
          offset,
        });
        const fresh = res.items.find(
          (g) =>
            g.link_type_id === group.link_type_id &&
            g.direction === group.direction &&
            g.target_type_id === group.target_type_id
        );
        if (!fresh || fresh.objects.length === 0) return;
        const result = addNeighbourGroup(graphStateRef.current, selectedKey, fresh);
        commit(result.graph);
        setExpanded((prev) => ({
          ...prev,
          [`${selectedKey}|${linkGroupKey(fresh)}`]: offset + fresh.objects.length,
        }));
      } catch (e) {
        toast.error(e instanceof Error ? e.message : t('graphExpandFailed'));
      }
    },
    [commit, selectedKey, t]
  );

  const expandAll = useCallback(async () => {
    const keys = [...selected].filter((key) => graphStateRef.current.nodes[key]);
    if (keys.length === 0) return;
    try {
      const results = await Promise.all(
        keys.map((key) => {
          const node = graphStateRef.current.nodes[key];
          return fetchObjectLinks(node.typeId, node.objectId, { perLink: EXPAND_ALL_PAGE });
        })
      );
      let next = graphStateRef.current;
      const added: Record<string, number> = {};
      keys.forEach((key, index) => {
        for (const group of results[index].items) {
          next = addNeighbourGroup(next, key, group).graph;
          added[`${key}|${linkGroupKey(group)}`] = group.objects.length;
        }
      });
      commit(next);
      setExpanded((prev) => {
        const out = { ...prev };
        for (const [key, value] of Object.entries(added)) {
          out[key] = Math.max(out[key] ?? 0, value);
        }
        return out;
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('graphExpandFailed'));
    }
  }, [commit, selected, t]);

  /** Add what a (possibly multi-step) Search Around found: its nodes and the links along the chain. */
  const addWalkResult = useCallback(
    (result: WalkResponse) => {
      let next = graphStateRef.current;
      for (const node of result.nodes) {
        next = addNode(next, {
          key: nodeKey(node.type_id, node.object_id),
          typeId: node.type_id,
          objectId: node.object_id,
          label: node.label || node.object_id,
          data: node.data,
        }).graph;
      }
      let edges = { ...next.edges };
      for (const edge of result.edges) {
        const source = nodeKey(edge.source.type_id, edge.source.object_id);
        const target = nodeKey(edge.target.type_id, edge.target.object_id);
        const key = edgeKey(edge.link_type_id, source, target);
        if (edges[key]) continue;
        edges = {
          ...edges,
          [key]: { key, linkTypeId: edge.link_type_id, name: edge.name, source, target },
        };
      }
      commit({ nodes: next.nodes, edges });
    },
    [commit]
  );

  /** The shortest chain between the two selected objects — added to the canvas and selected. */
  const shortestPath = useCallback(async () => {
    const keys = [...selected];
    if (keys.length !== 2) return;
    const [from, to] = keys.map((key) => graphStateRef.current.nodes[key]);
    if (!from || !to) return;
    try {
      const path = await fetchObjectPath(from.typeId, from.objectId, to.typeId, to.objectId, 4);
      if (!path.found) {
        toast.message(t('graphNoPath'));
        return;
      }
      let next = graphStateRef.current;
      for (const node of path.nodes) {
        if (!node.type_id) continue;
        next = addNode(next, {
          key: nodeKey(node.type_id, node.id),
          typeId: node.type_id,
          objectId: node.id,
          label: node.label || node.id,
        }).graph;
      }
      let edges = { ...next.edges };
      path.links.forEach((link, index) => {
        const a = path.nodes[index];
        const b = path.nodes[index + 1];
        if (!a?.type_id || !b?.type_id) return;
        const aKey = nodeKey(a.type_id, a.id);
        const bKey = nodeKey(b.type_id, b.id);
        const source = link.forward ? aKey : bKey;
        const target = link.forward ? bKey : aKey;
        const linkTypeId = link.link_type_id ?? link.name;
        const key = edgeKey(linkTypeId, source, target);
        if (!edges[key]) {
          edges = {
            ...edges,
            [key]: { key, linkTypeId, name: link.name, source, target },
          };
        }
      });
      commit({ nodes: next.nodes, edges });
      setSelected(
        new Set(
          path.nodes
            .filter((node): node is typeof node & { type_id: string } => Boolean(node.type_id))
            .map((node) => nodeKey(node.type_id, node.id))
        )
      );
      setTab('selection');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('graphExpandFailed'));
    }
  }, [commit, selected, t]);

  /** Open the Search Around panel from the right-edge tab: the single selected object and its first relation. */
  const openPanelFromSelection = () => {
    if (!selectedNode) return;
    const nodeGroups = groups ?? [];
    const first = nodeGroups.find((group) => (group.count ?? group.objects.length) > 0) ?? nodeGroups[0];
    if (!first) return;
    setPanelTarget({
      from: {
        typeId: selectedNode.typeId,
        objectId: selectedNode.objectId,
        typeName: typeById.get(selectedNode.typeId)?.name ?? '',
        label: selectedNode.label,
      },
      group: first,
      groups: nodeGroups,
    });
  };

  const deleteSelected = useCallback(() => {
    if (selected.size === 0) return;
    commit(removeNodes(graphStateRef.current, selected));
    setSelected(new Set());
    setTab('layers');
    // The panel's "x/y" counters describe nodes currently on the canvas; they are gone with the deletion.
    setExpanded({});
  }, [commit, selected]);

  const clearGraph = useCallback(() => {
    commit(EMPTY_GRAPH);
    setSelected(new Set());
    setExpanded({});
    setTab('layers');
  }, [commit]);

  const undo = useCallback(() => {
    const previous = past[past.length - 1];
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture([graph, ...future].slice(0, HISTORY_LIMIT));
    graphStateRef.current = previous;
    setGraph(previous);
    setSelected((s) => new Set([...s].filter((key) => previous.nodes[key])));
    // Undo may have removed the very neighbours a relation's "x/y" counted — start those counters over.
    setExpanded({});
  }, [future, graph, past]);

  const redo = useCallback(() => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast([...past, graph].slice(-HISTORY_LIMIT));
    graphStateRef.current = next;
    setGraph(next);
    setSelected((s) => new Set([...s].filter((key) => next.nodes[key])));
    setExpanded({});
  }, [future, graph, past]);

  const fit = useCallback(() => {
    fitGraph(graphRef.current);
  }, []);

  const nodeCount = Object.keys(graph.nodes).length;
  const edgeCount = Object.keys(graph.edges).length;

  return (
    <div className="object-graph">
      <div className="object-graph__menubar">
        <h1 className="object-graph__title">{t('graphTitle')}</h1>
        <ExplorerMenu />
      </div>
      <div className="object-graph__workspace">
        <GraphToolbar
          selectedCount={selected.size}
          groups={groups}
          expanded={expandedForSelected}
          layout={layout}
          onLayout={setLayout}
          onExpandGroup={(group, offset) => void expandGroup(group, offset)}
          onExpandAll={() => void expandAll()}
          onOpenFilters={(group) => {
            if (!selectedNode) return;
            setPanelTarget({
              from: {
                typeId: selectedNode.typeId,
                objectId: selectedNode.objectId,
                typeName: typeById.get(selectedNode.typeId)?.name ?? '',
                label: selectedNode.label,
              },
              group,
              groups: groups ?? [group],
            });
          }}
          onShortestPath={() => void shortestPath()}
          onLinksOnGraph={() => void linkCanvas(true)}
          onDelete={deleteSelected}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onUndo={undo}
          onRedo={redo}
          onFit={fit}
          onClear={clearGraph}
          hasNodes={nodeCount > 0}
          colorForType={colorForType}
          panelOpen={panelOpen}
          onTogglePanel={() => {
            setPanelOpen((open) => !open);
            // The canvas gets wider or narrower — re-fit once the new size is applied.
            window.setTimeout(() => fitGraph(graphRef.current, Object.keys(graphStateRef.current.nodes).length === 0), 80);
          }}
        />
        <div className="object-graph__body">
          {panelOpen ? (
          <GraphLeftPanel
            tab={tab}
            onTab={setTab}
            objectTypes={objectTypes}
            typeById={typeById}
            graph={graph}
            selected={selected}
            recent={recent}
            colorForType={colorForType}
            onOpenAdd={() => setAddOpen(true)}
            onAddObject={(typeId, objectId) => void addObject(typeId, objectId)}
            onAddType={(typeId) => void addType(typeId)}
            onCollapse={() => setPanelOpen(false)}
          />
          ) : null}
          <div className="object-graph__stage">
            <GraphCanvas
              graph={graph}
              selected={selected}
              layout={layout}
              colorForType={colorForType}
              graphRef={graphRef}
              onSelectNode={onSelectNode}
              onClearSelection={clearSelection}
            />
            {!panelTarget ? (
              <button
                type="button"
                className="object-graph__rail-tab"
                onClick={openPanelFromSelection}
                disabled={!selectedNode || !groups || groups.length === 0}
                title={t('graphSearchAround')}
              >
                {t('graphSearchAround')}
              </button>
            ) : null}
            {nodeCount === 0 ? (
              <p className="object-graph__empty">
                {t('graphEmptyPrefix')}{' '}
                <button type="button" className="btn-link" onClick={() => setAddOpen(true)}>
                  {t('graphEmptyAction')}
                </button>{' '}
                {t('graphEmptySuffix')}
              </p>
            ) : null}
          </div>
          {panelTarget ? (
            <SearchAroundPanel
              from={panelTarget.from}
              groups={panelTarget.groups}
              linkTypes={linkTypes}
              initialGroup={panelTarget.group}
              typeById={typeById}
              colorForType={colorForType}
              graphNodes={Object.values(graph.nodes)}
              selectedNodeKeys={selected}
              onClose={() => setPanelTarget(null)}
              onAdd={addWalkResult}
            />
          ) : null}
        </div>
        {addOpen ? (
          <AddObjectDialog
            onClose={() => setAddOpen(false)}
            onPick={(typeId, objectId) => {
              setAddOpen(false);
              void addObject(typeId, objectId);
            }}
            colorForType={colorForType}
          />
        ) : null}
        <footer className="object-graph__status">
          {t('graphCounts', { nodes: nodeCount, edges: edgeCount })}
          {nodeCount > 1 && edgeCount === 0 ? ` · ${t('graphNoEdgesHint')}` : ''}
        </footer>
      </div>
    </div>
  );
}
