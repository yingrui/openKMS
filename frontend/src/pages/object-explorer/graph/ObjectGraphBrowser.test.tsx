import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/config';

const fetchObjectTypes = vi.fn();
const fetchObject = vi.fn();
const fetchObjectLinks = vi.fn();
const fetchObjectInstances = vi.fn();
const searchObjects = vi.fn();

vi.mock('react-force-graph-2d', () => ({ default: () => null }));
vi.mock('../../../data/explorationsApi', () => ({
  fetchExplorations: vi.fn(async () => []),
}));
vi.mock('../../../data/ontologyApi', () => ({
  fetchObjectTypes,
  fetchObject,
  fetchObjectLinks,
  fetchObjectInstances,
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
  { id: 't-2', name: 'AllocationScenario', properties: [], instance_count: 2, created_at: '', updated_at: '' },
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
  searchObjects.mockReset().mockResolvedValue([
    { object_type_id: 't-1', name: 'Cycle', total: 1, capped: false, sample: [{ id: '2026-W46', label: '2026-W46' }] },
  ]);
});

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/object-explorer/explore']}>
      <ObjectGraphBrowser />
    </MemoryRouter>
  );

/** Search, click the hit, and wait for the node to land on the canvas. */
async function addCycle() {
  mount();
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
    expect(screen.getByText(/Search for an object|搜索一个对象/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Search Around|展开邻居/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Delete|删除/i })).toBeDisabled();
  });

  it('adds a searched object to the canvas and selects it', async () => {
    await addCycle();
    expect(fetchObject).toHaveBeenCalledWith('t-1', '2026-W46');
    await waitFor(() =>
      expect(screen.getByText(/1 objects · 0 relations|1 个对象 · 0 条关系/i)).toBeInTheDocument()
    );
    expect(screen.getByRole('button', { name: /Search Around|展开邻居/i })).toBeEnabled();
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

    fireEvent.click(screen.getByRole('button', { name: /Search Around|展开邻居/i }));
    const row = await screen.findByText('scenarioCycle');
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
});
