import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createExploration, patchExploration } from '../../data/explorationsApi';
import { saveExploration } from './saveExploration';

vi.mock('../../data/explorationsApi', () => ({
  createExploration: vi.fn(async (body: unknown) => ({ id: 'new', ...(body as object) })),
  patchExploration: vi.fn(async (id: string, body: unknown) => ({ id, ...(body as object) })),
}));

const saved = { id: 'row-1', name: '需求分布' } as never;

const base = {
  typeId: 'type-1',
  saved,
  shared: false,
  filters: ['tier:eq:A'],
  layout: { charts: [] },
  copySuffix: '(副本)',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('writing an exploration', () => {
  it('updates the row on screen rather than adding another one', async () => {
    await saveExploration({ ...base, mode: 'update', name: '新名字' });

    expect(patchExploration).toHaveBeenCalledWith('row-1', expect.objectContaining({ name: '新名字' }));
    expect(createExploration).not.toHaveBeenCalled();
  });

  it('keeps a copy distinguishable from the row it came from', async () => {
    /* Saving "as new" without renaming would otherwise leave two indistinguishable rows in the list. */
    await saveExploration({ ...base, mode: 'copy', name: '需求分布' });

    expect(createExploration).toHaveBeenCalledWith(
      expect.objectContaining({ name: '需求分布 (副本)', object_type_id: 'type-1' })
    );
  });

  it('uses the typed name for a copy when it was changed', async () => {
    await saveExploration({ ...base, mode: 'copy', name: '华东看板' });

    expect(createExploration).toHaveBeenCalledWith(expect.objectContaining({ name: '华东看板' }));
  });

  it('creates when there is no row on screen yet', async () => {
    await saveExploration({ ...base, saved: null, mode: 'create', name: '第一次保存' });

    expect(createExploration).toHaveBeenCalledWith(expect.objectContaining({ name: '第一次保存' }));
    expect(patchExploration).not.toHaveBeenCalled();
  });
});
