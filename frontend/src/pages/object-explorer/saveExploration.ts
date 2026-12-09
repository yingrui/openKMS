import {
  createExploration,
  patchExploration,
  type ExplorationResponse,
} from '../../data/explorationsApi';

/**
 * Writing an exploration: update the row on screen, or save the same contents as a new one.
 *
 * A plain function rather than a hook: the page keeps the four pieces of dialog state it already had, and this only
 * decides which endpoint is called and under what name — the part that differs between "save" and "save as".
 */
export async function saveExploration({
  mode,
  typeId,
  saved,
  name,
  shared,
  filters,
  layout,
  copySuffix,
}: {
  mode: 'update' | 'create' | 'copy';
  typeId: string;
  saved: ExplorationResponse | null;
  name: string;
  shared: boolean;
  filters: string[];
  layout: Record<string, unknown>;
  /** Appended when a copy would otherwise be named exactly like the row it came from. */
  copySuffix: string;
}): Promise<ExplorationResponse> {
  if (mode === 'update' && saved) {
    return patchExploration(saved.id, {
      name,
      visibility: shared ? 'shared' : 'private',
      filters,
      layout,
    });
  }
  return createExploration({
    name: mode === 'copy' && name === saved?.name ? `${name} ${copySuffix}` : name,
    object_type_id: typeId,
    filters,
    layout,
    visibility: shared ? 'shared' : 'private',
  });
}
