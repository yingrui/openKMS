import { describe, expect, it } from 'vitest';
import type { LinkTypeResponse } from '../../data/ontologyApi';
import { referenceColumns } from './referenceColumns';

const link = (over: Partial<LinkTypeResponse>): LinkTypeResponse =>
  ({
    id: 'l1',
    name: 'l',
    api_name: 'l',
    source_object_type_id: 't1',
    target_object_type_id: 't2',
    cardinality: 'many-to-one',
    source_key_property: 'distributor_id',
    target_key_property: 'id',
    ...over,
  }) as LinkTypeResponse;

describe('columns that hold another object’s key', () => {
  it('names a foreign key', () => {
    expect([...referenceColumns([link({})], 't1')]).toEqual(['distributor_id']);
  });

  it('ignores a many-to-many link, whose "source key" is the junction’s foreign key to this type', () => {
    /* InsuranceProduct → Disease (m2m) has source_key_property `id`: treating it as a reference hid the type's own key
       from its charts (4 cards, then 3) and titled the id column as if it held disease names. */
    expect([...referenceColumns([link({ cardinality: 'many-to-many', source_key_property: 'id' })], 't1')]).toEqual([]);
  });

  it('ignores links that start at another type', () => {
    expect([...referenceColumns([link({ source_object_type_id: 't9' })], 't1')]).toEqual([]);
  });
});
