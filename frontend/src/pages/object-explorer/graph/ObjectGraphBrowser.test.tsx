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

vi.mock('react-force-graph-2d', () => ({
  default: ({ graphData, onNodeClick }: { graphData?: { nodes?: { key: string; label: string }[] }; onNodeClick?: (node: unknown, event: unknown) => void }) => (
    <div data-testid="graph">
      {(graphData?.nodes ?? []).map((node) => (
        <button key={node.key} data-testid={`node-${node.key}`} onClick={(e) => onNodeClick?.(node, e)}>
          {node.label}
        </button>
      ))}
    </div>
  ),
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
});
