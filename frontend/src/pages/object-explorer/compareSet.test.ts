import { describe, expect, it } from 'vitest';
import { formatCustomCompare, parseCustomCompare } from './compareSet';

describe('a comparison set written on the spot', () => {
  it('round-trips conditions whose values hold a colon', () => {
    /* `2026-W46` is fine, but a timestamp or a URN is not: the parts have to survive the address. */
    const filters = ['tier:eq:A', '@plan/cycle:eq:2026-W46', 'created:lt:2026-01-10T08:30:00'];

    expect(parseCustomCompare(formatCustomCompare(filters))).toEqual(filters);
  });

  it('keeps a value that contains the separator', () => {
    const filters = ['note:eq:a;b'];

    expect(parseCustomCompare(formatCustomCompare(filters))).toEqual(filters);
  });

  it('is not confused with the other targets', () => {
    expect(parseCustomCompare('all')).toBeNull();
    expect(parseCustomCompare('4b117663-06d7-4bd1-a2be-8e1ba20998cb')).toBeNull();
  });
});
