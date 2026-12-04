import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createElement, type ReactNode } from 'react';
import i18n from '../../i18n/config';
import { useObjectSetCompare } from './useObjectSetCompare';

void i18n;
const wrapper = (initial: string) => {
  const Wrapper = ({ children }: { children: ReactNode }) =>
    createElement(MemoryRouter, { initialEntries: [initial] }, children);
  return Wrapper;
};

describe('the comparison set', () => {
  it('hands back the same object across renders', () => {
    /* The charts' request depends on this object: a fresh literal each render made every render a new request —
       94 aggregate calls in three seconds, with recharts animating each answer. */
    const { result, rerender } = renderHook(() => useObjectSetCompare(), {
      wrapper: wrapper('/?vs=all'),
    });
    const first = result.current.set;

    rerender();

    expect(result.current.set).toBe(first);
  });

  it('does the same for a set written on the spot', () => {
    const { result, rerender } = renderHook(() => useObjectSetCompare(), {
      wrapper: wrapper('/?vs=c%3Aabove_max%253Aeq%253Afalse'),
    });
    const first = result.current.set;

    rerender();

    expect(result.current.set).toBe(first);
    expect(first?.filters).toEqual(['above_max:eq:false']);
  });
});
