import { describe, expect, it } from 'vitest';
import { defaultChartProps } from './defaultCharts';

const properties = [{ name: 'id' }, { name: 'name' }, { name: 'product_type' }, { name: 'premium_range' }];

describe('the charts a type opens with', () => {
  it('leaves the key out: an identity is not a dimension', () => {
    expect(
      defaultChartProps({ properties, displayProperty: 'name', keyProperties: ['id'] })
    ).toEqual(['name', 'product_type', 'premium_range']);
  });

  it('hides columns that only hold another object’s key', () => {
    expect(
      defaultChartProps({
        properties,
        displayProperty: 'name',
        keyProperties: ['id'],
        hidden: new Set(['premium_range']),
      })
    ).toEqual(['name', 'product_type']);
  });

  it('still draws something for a type that declares only its key', () => {
    expect(
      defaultChartProps({ properties: [{ name: 'id' }], keyProperties: ['id'] })
    ).toEqual(['id']);
  });

  it('never repeats a property', () => {
    expect(
      defaultChartProps({ properties: [{ name: 'name' }, { name: 'name' }], displayProperty: 'name' })
    ).toEqual(['name']);
  });
});
