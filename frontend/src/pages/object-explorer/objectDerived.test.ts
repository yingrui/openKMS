import { describe, expect, it } from 'vitest';
import type { ObjectTypeResponse } from '../../data/ontologyApi';
import { derivedFacts, readableProps } from './objectDerived';

const type = (properties: string[]): ObjectTypeResponse =>
  ({
    id: 't-1',
    name: 'Cycle',
    properties: properties.map((name) => ({ name, type: 'string' })),
    instance_count: 0,
    created_at: '',
    updated_at: '',
  }) as unknown as ObjectTypeResponse;

describe('the evidence a rule leaves beside its value', () => {
  it('reads the rule, its version, the time and what the condition walked through', () => {
    const facts = derivedFacts({
      cycle: '2026-W46',
      has_history: 'yes',
      has_history__derived: JSON.stringify({
        by: 'rule:rule-e281b922a0ff@v2',
        from: ['2026-W45', '2026-W44'],
        at: '2026-12-14T12:05:24.309288+00:00',
      }),
    });
    expect(facts).toEqual([
      {
        property: 'has_history',
        value: 'yes',
        ruleId: 'rule-e281b922a0ff',
        ruleVersion: 2,
        at: '2026-12-14T12:05:24.309288+00:00',
        from: ['2026-W45', '2026-W44'],
      },
    ]);
  });

  it('keeps the value even when the evidence is not something it can read', () => {
    const facts = derivedFacts({ tier: 'high', tier__derived: 'not json' });
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ property: 'tier', value: 'high', ruleId: null, from: [] });
  });

  it('says nothing for an object no rule has touched', () => {
    expect(derivedFacts({ cycle: '2026-W46', id: 'x' })).toEqual([]);
  });
});

describe('the property list after the derived values are taken out', () => {
  const facts = derivedFacts({
    has_history: 'yes',
    has_history__derived: '{"by":"rule:r@v1"}',
  });

  it('hides both the derived value and its evidence string', () => {
    const entries = readableProps(
      { cycle: '2026-W46', has_history: 'yes', has_history__derived: '{"by":"rule:r@v1"}', ends_on: '2026-11-30' },
      type(['cycle', 'has_history', 'ends_on']),
      facts
    );
    expect(entries.map(([name]) => name)).toEqual(['cycle', 'ends_on']);
  });

  it('keeps the type’s declared order and puts undeclared properties after it', () => {
    const entries = readableProps({ z: 1, ends_on: 'b', cycle: 'a' }, type(['cycle', 'ends_on']), []);
    expect(entries.map(([name]) => name)).toEqual(['cycle', 'ends_on', 'z']);
  });
});
