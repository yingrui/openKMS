import { describe, expect, it } from 'vitest';
import { explorationTypePath, savedExplorationPath } from './explorationPath';

describe('exploration addresses', () => {
  it('puts a type and a saved exploration in different shapes', () => {
    expect(explorationTypePath('t1')).toBe('/object-explorer/explorations/t1');
    expect(savedExplorationPath('s1')).toBe('/object-explorer/explorations/saved/s1');
  });

  it('never puts both subjects in one address', () => {
    /* The saved address carries no type: the row is the authority on which type it belongs to. */
    expect(savedExplorationPath('s1')).not.toContain('?');
    expect(explorationTypePath('t1')).not.toContain('saved');
  });
});
