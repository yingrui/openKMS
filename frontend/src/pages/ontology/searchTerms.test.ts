import { describe, expect, it } from 'vitest';
import { queryTerms } from './searchTerms';

describe('the words of a query, for the cards', () => {
  it('drops the operators and keeps the words', () => {
    expect(queryTerms('突破 OR 规划 NOT CPI')).toEqual(['突破', '规划', 'cpi']);
  });

  it('treats parentheses and quotes as separators', () => {
    expect(queryTerms('(a OR b) AND "yellow cab"')).toEqual(['a', 'b', 'yellow', 'cab']);
    expect(queryTerms('（突破）')).toEqual(['突破']);
  });

  it('does not treat a word that merely contains an operator as one', () => {
    expect(queryTerms('android')).toEqual(['android']);
  });

  it('is empty for an empty query', () => {
    expect(queryTerms('   ')).toEqual([]);
  });
});
