import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n/config';

const types = [
  {
    id: 'type-1',
    name: 'Holding',
    api_name: 'Holding',
    description: '持仓',
    properties: [{ name: 'ts_code', type: 'string', required: false }],
  },
];

vi.mock('../../data/ontologyApi', () => ({
  fetchObjectTypes: vi.fn(async () => ({ items: types, total: 1 })),
  fetchObjectInstances: vi.fn(async () => ({ items: [], total: 0 })),
}));
vi.mock('../../data/ontologyGroupsApi', () => ({
  fetchOntologyGroups: vi.fn(async () => []),
}));
vi.mock('../../data/explorationsApi', () => ({
  fetchExplorations: vi.fn(async () => []),
  deleteExploration: vi.fn(async () => undefined),
  filterTexts: () => [],
}));

const { ObjectsList } = await import('./ObjectsList');

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/object-explorer/explorations']}>
      <ObjectsList />
    </MemoryRouter>
  );

/**
 * The index is re-entered constantly: look at a type, come back, look at another.
 *
 * It used to paint a blank, then a spinner, then the header over an empty nav, then the list — the whole page thrown
 * away on every unmount. A revisit now paints what it saw last time and revalidates behind it.
 */
describe('the explorer home', () => {
  it('paints the previous list on the way back in, without waiting for the requests', async () => {
    const first = mount();
    await waitFor(() => expect(screen.getByText('Holding')).toBeInTheDocument());
    first.unmount();

    const second = mount();
    /* Synchronously: no Loading, no empty body. */
    expect(screen.getByText('Holding')).toBeInTheDocument();
    second.unmount();
  });
});
