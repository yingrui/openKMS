import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/config';

const fetchObjectTypes = vi.fn();
const fetchObject = vi.fn();
const fetchObjectLinks = vi.fn();
const fetchObjectInstances = vi.fn();
const searchObjects = vi.fn();
const fetchObjectPath = vi.fn();
const fetchLinksBetween = vi.fn();
const fetchWalk = vi.fn();
const fetchLinkTypes = vi.fn();
const fetchSearchArounds = vi.fn();
const createSearchAround = vi.fn();
const deleteSearchAround = vi.fn();

const graphProps = vi.hoisted(() => ({
  current: null as null | {
    graphData?: { nodes?: { key: string; label: string }[] };
    nodeCanvasObject?: (node: unknown, ctx: unknown, scale: number) => void;
    linkCanvasObject?: (link: unknown, ctx: unknown, scale: number) => void;
    onNodeClick?: (node: unknown, event: unknown) => void;
    dagMode?: string;
  },
}));
vi.mock('react-force-graph-2d', () => ({
  default: ({
    graphData,
    onNodeClick,
    dagMode,
    nodeCanvasObject,
    linkCanvasObject,
  }: {
    graphData?: { nodes?: { key: string; label: string }[] };
    onNodeClick?: (node: unknown, event: unknown) => void;
    dagMode?: string;
    nodeCanvasObject?: (node: unknown, ctx: unknown, scale: number) => void;
    linkCanvasObject?: (link: unknown, ctx: unknown, scale: number) => void;
  }) => {
    graphProps.current = { graphData, onNodeClick, dagMode, nodeCanvasObject, linkCanvasObject };
    return (
      <div data-testid="graph" data-dag={dagMode ?? ''}>
        {(graphData?.nodes ?? []).map((node) => (
          <button key={node.key} data-testid={`node-${node.key}`} onClick={(e) => onNodeClick?.(node, e)}>
            {node.label}
          </button>
        ))}
      </div>
    );
  },
}));
vi.mock('../../../data/objectPathApi', () => ({
  fetchObjectPath,
  fetchLinksBetween,
  fetchWalk,
  fetchSearchArounds,
  createSearchAround,
  deleteSearchAround,
}));
vi.mock('../../../data/explorationsApi', () => ({
  fetchExplorations: vi.fn(async () => []),
}));
vi.mock('../../../data/ontologyApi', () => ({
  fetchObjectTypes,
  fetchObject,
  fetchObjectLinks,
  fetchObjectInstances,
  fetchLinkTypes,
  searchObjects,
}));

class Path2DStub {
  path: string;
  constructor(path: string) {
    this.path = path;
  }
}
globalThis.Path2D = globalThis.Path2D ?? (Path2DStub as unknown as typeof Path2D);

/** A recording 2D context: enough of the API for GraphCanvas's node/link painters. */
function stubCtx() {
  const fillText = vi.fn();
  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    textAlign: "",
    textBaseline: "",
    lineJoin: "",
    lineCap: "",
    globalAlpha: 1,
    measureText: (text: string) => ({ width: text.length * 7 }),
    fillText,
    roundRect: vi.fn(),
    rect: vi.fn(),
    beginPath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fillText };
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as unknown as typeof ResizeObserver);

const { ObjectGraphBrowser } = await import('./ObjectGraphBrowser');

const TYPES = [
  { id: 't-1', name: 'Cycle', properties: [], instance_count: 3, created_at: '', updated_at: '' },
  { id: 't-2', name: 'AllocationScenario', properties: [{ name: 'name', type: 'string', required: false }], instance_count: 2, created_at: '', updated_at: '' },
];

const GROUP = {
  link_type_id: 'lt-1',
  api_name: 'scenarioCycle',
  name: 'scenarioCycle',
  direction: 'out',
  target_type_id: 't-2',
  target_type_name: 'AllocationScenario',
  objects: [
    { id: 's-1', label: 'Scenario A', data: { name: 'Scenario A' } },
    { id: 's-2', label: 'Scenario B', data: { name: 'Scenario B' } },
  ],
  count: 42,
  has_more: true,
};

beforeEach(() => {
  window.localStorage.clear();
  fetchObjectTypes.mockReset().mockResolvedValue({ items: TYPES, total: 2 });
  fetchObject.mockReset().mockResolvedValue({ id: '2026-W46', object_type_id: 't-1', data: { cycle: '2026-W46' } });
  fetchObjectLinks.mockReset().mockResolvedValue({ items: [GROUP] });
  fetchObjectInstances.mockReset().mockResolvedValue({ items: [], total: 0 });
  fetchObjectPath.mockReset().mockResolvedValue({ found: false, nodes: [], links: [] });
  fetchLinksBetween.mockReset().mockResolvedValue([]);
  fetchWalk.mockReset().mockResolvedValue({ counts: [], nodes: [], edges: [] });
  fetchLinkTypes.mockReset().mockResolvedValue({ items: [], total: 0 });
  fetchSearchArounds.mockReset().mockResolvedValue([]);
  createSearchAround.mockReset().mockResolvedValue({
    id: 'sa-1',
    name: 'Weekly forecast walk',
    object_type_id: 't-1',
    steps: [{ link_type_id: 'lt-1', direction: 'out', filters: [] }],
  });
  deleteSearchAround.mockReset().mockResolvedValue(undefined);
  searchObjects.mockReset().mockResolvedValue([
    { object_type_id: 't-1', name: 'Cycle', total: 1, capped: false, sample: [{ id: '2026-W46', label: '2026-W46' }] },
  ]);
});

const toolbarSearchAround = () => {
  const button = [...document.querySelectorAll('.object-graph__toolbar button')].find((b) =>
    /Search Around|展开邻居/i.test(b.textContent ?? '')
  );
  if (!button) throw new Error('no Search Around button in the toolbar');
  return button;
};

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/object-explorer/explore']}>
      <ObjectGraphBrowser />
    </MemoryRouter>
  );

/** Search, click the hit, and wait for the node to land on the canvas. */
async function addCycle() {
  mount();
  await waitFor(() => expect(document.querySelector('.object-graph__add-btn')).not.toBeNull());
  fireEvent.click(document.querySelector('.object-graph__add-btn')!);
  const input = await screen.findByPlaceholderText(/search objects|搜索对象/i);
  fireEvent.change(input, { target: { value: '2026-W46' } });
  const hit = await screen.findByText('2026-W46', {}, { timeout: 2000 });
  fireEvent.click(hit);
  await screen.findByRole('heading', { level: 2, name: '2026-W46' });
}

describe('the object graph browser', () => {
  it('opens empty, with a hint and no selection actions', async () => {
    mount();
    expect(await screen.findByText(/objects · .*relations|个对象 · .*条关系/i)).toBeInTheDocument();
    expect(screen.getByText(/This graph is empty|这张图是空的/i)).toBeInTheDocument();
    expect(toolbarSearchAround()).toBeDisabled();
    expect(screen.getByRole('button', { name: /Delete|删除/i })).toBeDisabled();
  });

  it('adds a searched object to the canvas and selects it', async () => {
    await addCycle();
    expect(fetchObject).toHaveBeenCalledWith('t-1', '2026-W46');
    await waitFor(() =>
      expect(screen.getByText(/1 objects · 0 relations|1 个对象 · 0 条关系/i)).toBeInTheDocument()
    );
    expect(toolbarSearchAround()).toBeEnabled();
    // The selection tab is now open and shows the object's type and properties.
    expect(screen.getByText('Cycle')).toBeInTheDocument();
  });

  it('lists the relation with its total, and expands a page of neighbours', async () => {
    await addCycle();
    // The selection triggers a links read (the Search Around menu's counts).
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fetchObjectLinks.mockClear().mockResolvedValue({
      items: [{ ...GROUP, objects: GROUP.objects }],
    });

    fireEvent.click(toolbarSearchAround());
    const row = await screen.findByText(/scenarioCycle/);
    expect(row.closest('button')!.textContent).toMatch(/42/);

    fireEvent.click(row.closest('button')!);
    await waitFor(() =>
      expect(screen.getByText(/3 objects · 2 relations|3 个对象 · 2 条关系/i)).toBeInTheDocument()
    );
    expect(fetchObjectLinks).toHaveBeenCalledWith('t-1', '2026-W46', { perLink: 25, offset: 0 });
  });

  it('undoes and redoes a canvas change', async () => {
    await addCycle();
    fetchObjectLinks.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Delete|删除/i }));
    await waitFor(() =>
      expect(screen.getByText(/0 objects · 0 relations|0 个对象 · 0 条关系/i)).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole('button', { name: /Undo|撤销/i }));
    await waitFor(() =>
      expect(screen.getByText(/1 objects · 0 relations|1 个对象 · 0 条关系/i)).toBeInTheDocument()
    );
  });

  it('finds the shortest path between the two selected objects', async () => {
    await addCycle();
    /* A second object via the type list (the mocked instances carry one). */
    fetchObjectInstances.mockResolvedValue({
      items: [{ id: 's-1', data: { name: 'Scenario A' } }],
      total: 1,
    });
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    fireEvent.click(screen.getByText('AllocationScenario'));
    const second = await screen.findByTestId('node-t-2:s-1');
    // Select 2026-W46, then Cmd-click the second node.
    fireEvent.click(screen.getByTestId('node-t-1:2026-W46'));
    fireEvent.click(second, { ctrlKey: true });

    fetchObjectPath.mockResolvedValue({
      found: true,
      nodes: [
        { id: '2026-W46', type_id: 't-1', type_name: 'Cycle', label: '2026-W46' },
        { id: 's-1', type_id: 't-2', type_name: 'AllocationScenario', label: 'Scenario A' },
      ],
      links: [{ link_type_id: 'lt-1', name: 'scenarioCycle', forward: false }],
    });

    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('menuitem', { name: /Shortest path|最短路径/i }));

    await waitFor(() =>
      expect(screen.getByText(/2 objects · 1 relations|2 个对象 · 1 条关系/i)).toBeInTheDocument()
    );
    expect(fetchObjectPath).toHaveBeenCalledWith('t-1', '2026-W46', 't-2', 's-1', 4);
  });

  it('adds links between objects already on the canvas', async () => {
    await addCycle();
    fetchObjectInstances.mockResolvedValue({
      items: [{ id: 's-1', data: { name: 'Scenario A' } }],
      total: 1,
    });
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    fireEvent.click(screen.getByText('AllocationScenario'));
    await screen.findByTestId('node-t-2:s-1');

    fetchLinksBetween.mockResolvedValue([
      {
        link_type_id: 'lt-1',
        name: 'scenarioCycle',
        source: { type_id: 't-2', object_id: 's-1' },
        target: { type_id: 't-1', object_id: '2026-W46' },
      },
    ]);
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('menuitem', { name: /Links to objects on graph|画布内连线/i }));

    await waitFor(() =>
      expect(screen.getByText(/2 objects · 1 relations|2 个对象 · 1 条关系/i)).toBeInTheDocument()
    );
    expect(fetchLinksBetween).toHaveBeenCalledWith([
      { type_id: 't-1', object_id: '2026-W46' },
      { type_id: 't-2', object_id: 's-1' },
    ]);
  });

  it('draws the links between a type’s instances as they are added', async () => {
    mount();
    await screen.findByText('Cycle');
    fetchObjectInstances.mockResolvedValue({
      items: [
        { id: 'a', data: { cycle: 'a' } },
        { id: 'b', data: { cycle: 'b' } },
      ],
      total: 2,
    });
    fetchLinksBetween.mockResolvedValue([
      {
        link_type_id: 'lt-x',
        name: 'prevCycle',
        source: { type_id: 't-1', object_id: 'a' },
        target: { type_id: 't-1', object_id: 'b' },
      },
    ]);

    fireEvent.click(screen.getByText('Cycle'));

    await waitFor(() =>
      expect(screen.getByText(/2 objects · 1 relations|2 个对象 · 1 条关系/i)).toBeInTheDocument()
    );
    expect(fetchLinksBetween).toHaveBeenCalledWith([
      { type_id: 't-1', object_id: 'a' },
      { type_id: 't-1', object_id: 'b' },
    ]);
  });

  it('groups the menu by object type and filters the list as you type', async () => {
    fetchObjectLinks.mockResolvedValue({
      items: [
        GROUP,
        {
          link_type_id: 'lt-2',
          api_name: 'prevCycle',
          name: 'prevCycle',
          direction: 'out',
          target_type_id: 't-3',
          target_type_name: 'PrevCycleType',
          objects: [{ id: 'X', label: 'X', data: {} }],
          count: 1,
          has_more: false,
        },
      ],
    });
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());

    fireEvent.click(toolbarSearchAround());
    await screen.findByText(/scenarioCycle/);
    expect(screen.getByText(/prevCycle/)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Filter relations|过滤关系/i), {
      target: { value: 'prev' },
    });
    expect(screen.queryByText(/scenarioCycle/)).toBeNull();
    expect(screen.getByText(/prevCycle/)).toBeInTheDocument();
  });

  it('collapses and re-opens the layers panel from the toolbar', async () => {
    mount();
    expect(await screen.findByRole('tab', { name: /Layers|图层/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Collapse panel|收起面板/i }));
    expect(screen.queryByRole('tab', { name: /Layers|图层/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Show layers|展开面板/i }));
    expect(screen.getByRole('tab', { name: /Layers|图层/i })).toBeInTheDocument();
  });

  it('opens the Search Around panel from a relation row and adds its result', async () => {
    fetchWalk.mockResolvedValue({
      counts: [42],
      nodes: [
        { type_id: 't-2', object_id: 's-1', label: 'Scenario A', data: {} },
        { type_id: 't-2', object_id: 's-2', label: 'Scenario B', data: {} },
      ],
      edges: [
        {
          link_type_id: 'lt-1',
          name: 'scenarioCycle',
          source: { type_id: 't-1', object_id: '2026-W46' },
          target: { type_id: 't-2', object_id: 's-1' },
        },
        {
          link_type_id: 'lt-1',
          name: 'scenarioCycle',
          source: { type_id: 't-1', object_id: '2026-W46' },
          target: { type_id: 't-2', object_id: 's-2' },
        },
      ],
    });
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());

    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    expect(await screen.findByText(/Resulting objects|结果对象/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());
    expect(fetchWalk).toHaveBeenCalledWith('t-1', '2026-W46', [
      { link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] },
    ]);

    fireEvent.click(screen.getByRole('button', { name: /Add to canvas|添加到画布/i }));
    await waitFor(() =>
      expect(screen.getByText(/3 objects · 2 relations|3 个对象 · 2 条关系/i)).toBeInTheDocument()
    );
  });

  it('adds a second step from the current result type', async () => {
    fetchLinkTypes.mockResolvedValue({
      items: [
        {
          id: 'lt-2',
          name: 'allocates',
          source_object_type_id: 't-2',
          target_object_type_id: 't-3',
          source_object_type_name: 'AllocationScenario',
          target_object_type_name: 'Distributor',
        },
      ],
      total: 1,
    });
    fetchWalk.mockResolvedValue({
      counts: [42, 7],
      nodes: [],
      edges: [],
    });
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    await screen.findByText(/Resulting objects|结果对象/i);

    fireEvent.click(await screen.findByRole('button', { name: /Add link|添加下一步/i }));
    await waitFor(() =>
      expect(fetchWalk).toHaveBeenLastCalledWith('t-1', '2026-W46', [
        { link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] },
        { link_type_id: 'lt-2', direction: 'out', filters: [], object_ids: [] },
      ])
    );
    expect(await screen.findByText(/Step 2|第 2 步/i)).toBeInTheDocument();
  });

  it('saves the chain as a Search Around for the start type', async () => {
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    await screen.findByText(/Resulting objects|结果对象/i);

    fireEvent.click(screen.getByRole('button', { name: /Save…|保存…/i }));
    fireEvent.change(await screen.findByPlaceholderText(/Name|名称/i), {
      target: { value: 'Weekly forecast walk' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Save$|^保存$/i }));

    await waitFor(() =>
      expect(createSearchAround).toHaveBeenCalledWith({
        name: 'Weekly forecast walk',
        object_type_id: 't-1',
        steps: [{ link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] }],
      })
    );
    expect(await screen.findByRole('option', { name: 'Weekly forecast walk' })).toBeInTheDocument();
  });

  it('does not offer Shortest path until exactly two objects are selected', async () => {
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    expect(await screen.findByRole('menuitem', { name: /Shortest path|最短路径/i })).toBeDisabled();
  });

  it('expands every relation with All linked objects', async () => {
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('menuitem', { name: /All linked objects|全部邻居/i }));
    await waitFor(() =>
      expect(fetchObjectLinks).toHaveBeenCalledWith('t-1', '2026-W46', { perLink: 10 })
    );
    await waitFor(() =>
      expect(screen.getByText(/3 objects · 2 relations|3 个对象 · 2 条关系/i)).toBeInTheDocument()
    );
  });

  it('remembers the added object under Recent and re-selects it without refetching', async () => {
    await addCycle();
    expect(window.localStorage.getItem('openkms.objectGraph.recent')).toContain('2026-W46');
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    expect(screen.getByText(/Recent|最近查看/i)).toBeInTheDocument();
    fetchObject.mockClear();
    fireEvent.click(document.querySelectorAll('.object-graph__row')[0]!);
    await screen.findByRole('heading', { level: 2, name: '2026-W46' });
    expect(fetchObject).not.toHaveBeenCalled();
  });

  it('lists several selected objects in the Selection tab', async () => {
    await addCycle();
    fetchObjectInstances.mockResolvedValue({
      items: [{ id: 's-1', data: { name: 'Scenario A' } }],
      total: 1,
    });
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    fireEvent.click(screen.getByText('AllocationScenario'));
    const second = await screen.findByTestId('node-t-2:s-1');
    fireEvent.click(screen.getByTestId('node-t-1:2026-W46'));
    fireEvent.click(second, { ctrlKey: true });
    expect(screen.getByText(/2 objects selected|已选 2 个对象/i)).toBeInTheDocument();
    expect(document.querySelectorAll('.object-graph__panel .object-graph__legend-row')).toHaveLength(2);
  });

  it('opens the Search Around panel from the right-edge tab', async () => {
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    const tab = document.querySelector('.object-graph__rail-tab') as HTMLButtonElement;
    expect(tab).not.toBeNull();
    fireEvent.click(tab);
    expect(await screen.findByText(/Resulting objects|结果对象/i)).toBeInTheDocument();
  });

  it('says no links are drawn yet when several objects are unconnected', async () => {
    await addCycle();
    fetchObjectInstances.mockResolvedValue({
      items: [{ id: 's-1', data: { name: 'Scenario A' } }],
      total: 1,
    });
    fetchLinksBetween.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    fireEvent.click(screen.getByText('AllocationScenario'));
    await screen.findByTestId('node-t-2:s-1');
    await waitFor(() =>
      expect(screen.getByText(/no links drawn yet|还没有连线/i)).toBeInTheDocument()
    );
  });

  it('shows a hint before typing and when nothing matches', async () => {
    mount();
    await screen.findByText('Cycle');
    fireEvent.click(document.querySelector('.object-graph__add-btn')!);
    expect(
      await screen.findByText(/Type to search objects|输入关键字搜索对象/i)
    ).toBeInTheDocument();
    searchObjects.mockResolvedValue([]);
    fireEvent.change(screen.getByPlaceholderText(/search objects|搜索对象/i), {
      target: { value: 'zzz' },
    });
    expect(
      await screen.findByText(/No object matches that|没有匹配的对象/i, {}, { timeout: 2000 })
    ).toBeInTheDocument();
  });

  it('opens the add dialog from the empty canvas hint', async () => {
    mount();
    await screen.findByText(/This graph is empty|这张图是空的/i);
    fireEvent.click(document.querySelector('.object-graph__empty button')!);
    expect(await screen.findByPlaceholderText(/search objects|搜索对象/i)).toBeInTheDocument();
  });

  it('passes the chosen layout to the canvas', async () => {
    await addCycle();
    fireEvent.click(screen.getByRole('button', { name: /Layout mode|布局模式/i }));
    fireEvent.click(
      await screen.findByRole('menuitemradio', {
        name: /Hierarchy \(Left to Right\)|层级（从左到右）/i,
      })
    );
    expect(document.querySelector('[data-testid="graph"]')!.getAttribute('data-dag')).toBe('lr');
  });

  it('loads a saved Search Around into the panel and deletes it', async () => {
    fetchLinkTypes.mockResolvedValue({
      items: [
        {
          id: 'lt-1',
          name: 'scenarioCycle',
          source_object_type_id: 't-1',
          target_object_type_id: 't-2',
          source_object_type_name: 'Cycle',
          target_object_type_name: 'AllocationScenario',
        },
      ],
      total: 1,
    });
    fetchSearchArounds.mockResolvedValue([
      {
        id: 'sa-9',
        name: 'Saved walk',
        object_type_id: 't-1',
        steps: [{ link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] }],
      },
    ]);
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    await screen.findByText(/Resulting objects|结果对象/i);

    fireEvent.change(screen.getByLabelText(/Saved Search Arounds|已保存的 Search Around/i), {
      target: { value: 'sa-9' },
    });
    await waitFor(() =>
      expect(fetchWalk).toHaveBeenLastCalledWith('t-1', '2026-W46', [
        { link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] },
      ])
    );

    fireEvent.click(
      screen.getByRole('button', { name: /Delete saved Search Around|删除已保存的 Search Around/i })
    );
    await waitFor(() => expect(deleteSearchAround).toHaveBeenCalledWith('sa-9'));
    expect(screen.queryByRole('option', { name: 'Saved walk' })).toBeNull();
  });

  it('removes a step and stops adding after four', async () => {
    fetchLinkTypes.mockResolvedValue({
      items: [
        {
          id: 'lt-2',
          name: 'allocates',
          source_object_type_id: 't-2',
          target_object_type_id: 't-2',
          source_object_type_name: 'AllocationScenario',
          target_object_type_name: 'AllocationScenario',
        },
      ],
      total: 1,
    });
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    await screen.findByText(/Resulting objects|结果对象/i);

    const addLink = () => screen.getByRole('button', { name: /Add link|添加下一步/i });
    fireEvent.click(addLink());
    await screen.findByText(/Step 2|第 2 步/i);
    // Remove the second step again.
    fireEvent.click(screen.getAllByLabelText(/Remove step|移除这一步/i)[1]);
    await waitFor(() => expect(screen.queryByText(/Step 2|第 2 步/i)).toBeNull());

    fireEvent.click(addLink());
    fireEvent.click(addLink());
    fireEvent.click(addLink());
    expect(await screen.findByText(/Step 4|第 4 步/i)).toBeInTheDocument();
    expect(addLink()).toBeDisabled();
  });

  it('restricts a step to the objects selected on the canvas (intersection)', async () => {
    await addCycle();
    fetchObjectInstances.mockResolvedValue({
      items: [{ id: 's-1', data: { name: 'Scenario A' } }],
      total: 1,
    });
    fireEvent.click(screen.getByRole('tab', { name: /Layers|图层/i }));
    fireEvent.click(screen.getByText('AllocationScenario'));
    await screen.findByTestId('node-t-2:s-1');

    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());
    fireEvent.click(toolbarSearchAround());
    fireEvent.click(await screen.findByRole('button', { name: /Filter results|筛选结果/i }));
    await screen.findByText(/Resulting objects|结果对象/i);

    // Select the t-2 node: the panel belongs to the t-1 node, and stays open.
    fireEvent.click(screen.getByTestId('node-t-2:s-1'));
    fireEvent.click(await screen.findByRole('button', { name: /Use the 1 selected|用画布上选中的 1 个/i }));

    await waitFor(() =>
      expect(fetchWalk).toHaveBeenLastCalledWith('t-1', '2026-W46', [
        { link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: ['s-1'] },
      ])
    );

    // The chip can be removed, which lifts the restriction.
    fireEvent.click(screen.getByRole('button', { name: /Remove Scenario A|移除 Scenario A/i }));
    await waitFor(() =>
      expect(fetchWalk).toHaveBeenLastCalledWith('t-1', '2026-W46', [
        { link_type_id: 'lt-1', direction: 'out', filters: [], object_ids: [] },
      ])
    );
  });

  it('clears the relation’s added counter when undo removes those neighbours', async () => {
    await addCycle();
    await waitFor(() => expect(fetchObjectLinks).toHaveBeenCalled());

    fireEvent.click(toolbarSearchAround());
    fireEvent.click((await screen.findByText(/scenarioCycle/)).closest('button')!);
    await waitFor(() =>
      expect(screen.getByText(/3 objects · 2 relations|3 个对象 · 2 条关系/i)).toBeInTheDocument()
    );

    // The row reads 2/42 — two of the 42 neighbours have been added.
    fireEvent.click(toolbarSearchAround());
    const expandedRow = await screen.findByText(/scenarioCycle/);
    expect(expandedRow.closest('button')!.textContent).toMatch(/2\/42/);

    // Undo takes the two neighbours off the canvas; the menu must show 42 again, not 2/42.
    fireEvent.click(toolbarSearchAround()); // close the menu first
    fireEvent.click(screen.getByTitle(/Undo|撤销/i));
    fireEvent.click(toolbarSearchAround());
    const afterUndo = await screen.findByText(/scenarioCycle/);
    expect(afterUndo.closest('button')!.textContent).toMatch(/42/);
    expect(afterUndo.closest('button')!.textContent).not.toMatch(/\/42/);
  });

  it('draws the node label and the link name on the canvas', async () => {
    await addCycle();
    const props = graphProps.current!;
    const node = props.graphData!.nodes![0];

    const nodeCtx = stubCtx();
    props.nodeCanvasObject!({ ...node, x: 0, y: 0 }, nodeCtx.ctx, 1);
    expect(nodeCtx.fillText).toHaveBeenCalledWith('2026-W46', 0, expect.any(Number));

    const linkCtx = stubCtx();
    props.linkCanvasObject!(
      { name: 'scenarioCycle', source: { x: 0, y: 0 }, target: { x: 100, y: 0 } },
      linkCtx.ctx,
      1
    );
    expect(linkCtx.fillText).toHaveBeenCalledWith('scenarioCycle', 50, 0);

    // A curved link's label follows the bezier midpoint (control point (50, 70) → (50, 35)), not the chord.
    const curvedCtx = stubCtx();
    props.linkCanvasObject!(
      {
        name: 'scenarioCycle',
        source: { x: 0, y: 0 },
        target: { x: 100, y: 0 },
        __controlPoints: [50, 70],
      },
      curvedCtx.ctx,
      1
    );
    expect(curvedCtx.fillText).toHaveBeenCalledWith('scenarioCycle', 50, 35);
  });
});
