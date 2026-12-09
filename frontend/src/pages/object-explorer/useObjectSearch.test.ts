import { describe, expect, it } from 'vitest';
import { isSearchableQuery, minQueryLength } from './useObjectSearch';

describe('how short a query may be', () => {
  it('asks the graph for one Chinese character', () => {
    /* 党 is a word, not a prefix: requiring two characters made CauseEvent unreachable from the home page. */
    expect(isSearchableQuery('党')).toBe(true);
    expect(isSearchableQuery(' 党 ')).toBe(true);
    expect(minQueryLength('党')).toBe(1);
  });

  it('waits for two Latin characters', () => {
    expect(isSearchableQuery('a')).toBe(false);
    expect(isSearchableQuery('ab')).toBe(true);
    expect(minQueryLength('abc')).toBe(2);
  });

  it('treats an empty query as nothing to search for', () => {
    expect(isSearchableQuery('')).toBe(false);
    expect(isSearchableQuery('   ')).toBe(false);
  });
});
