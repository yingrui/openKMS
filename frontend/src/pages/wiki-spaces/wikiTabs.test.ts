import { describe, expect, it } from 'vitest';
import { GRAPH_KEY, pageTabKeys, tabAfterClose, tabKeyForPage, withOpenTab } from './wikiTabs';

const a = tabKeyForPage('a');
const b = tabKeyForPage('b');
const c = tabKeyForPage('c');

describe('wiki tab order', () => {
  it('keeps the order pages were opened in, whatever is active', () => {
    const openOrder = [GRAPH_KEY, a, b, c];
    expect(pageTabKeys(openOrder)).toEqual([a, b, c]);
    // Activating another page is not an input to the order at all — that is the fix.
    expect(pageTabKeys(openOrder)).toEqual([a, b, c]);
  });

  it('opening a page that is already open does not move it', () => {
    const openOrder = [GRAPH_KEY, a, b];
    expect(withOpenTab(openOrder, a)).toEqual([GRAPH_KEY, a, b]);
    expect(withOpenTab(openOrder, c)).toEqual([GRAPH_KEY, a, b, c]);
  });

  it('leaves Graph out of the page tabs', () => {
    expect(pageTabKeys([GRAPH_KEY])).toEqual([]);
    expect(pageTabKeys([])).toEqual([]);
  });
});

describe('which tab to show after closing', () => {
  it('takes the place of the closed one', () => {
    // [a, b, c] with b (index 1) closed → c slides into position 1.
    expect(tabAfterClose([a, c], 1)).toBe(c);
  });

  it('falls back to the last tab when the closed one was last', () => {
    expect(tabAfterClose([a, b], 2)).toBe(b);
  });

  it('falls back to Graph when nothing is left', () => {
    expect(tabAfterClose([], 0)).toBe(GRAPH_KEY);
  });
});
