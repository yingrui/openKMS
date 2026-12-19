import { describe, expect, it } from 'vitest';
import type { ObjectLinkGroup } from '../../data/ontologyApi';
import { fitLabel, labelUnits, neighborhoodLayout, NEIGHBORHOOD_MAX_NODES } from './neighborhoodLayout';

const group = (
  index: number,
  count: number,
  extra: Partial<ObjectLinkGroup> = {}
): ObjectLinkGroup => ({
  link_type_id: `lt-${index}`,
  api_name: `link_${index}`,
  name: `linkType${index}`,
  direction: 'out',
  target_type_id: `t-${index}`,
  target_type_name: `Target${index}`,
  objects: Array.from({ length: count }, (_, i) => ({
    id: `o-${index}-${i}`,
    label: `object ${index}.${i}`,
    data: {},
  })),
  has_more: false,
  ...extra,
});

describe('the neighbourhood star', () => {
  it('draws nothing for an object with no links', () => {
    expect(neighborhoodLayout([]).nodes).toHaveLength(0);
    expect(neighborhoodLayout([]).legend).toHaveLength(0);
  });

  it('places every returned object on the ring around the hub', () => {
    const layout = neighborhoodLayout([group(0, 3), group(1, 2)]);
    expect(layout.nodes).toHaveLength(5);
    for (const node of layout.nodes) {
      const dx = (node.x - layout.centerX) / layout.radiusX;
      const dy = (node.y - layout.centerY) / layout.radiusY;
      expect(dx * dx + dy * dy).toBeCloseTo(1, 6);
    }
  });

  it('keeps a group’s objects together on the ring', () => {
    const layout = neighborhoodLayout([group(0, 3), group(1, 2)]);
    const groups = layout.nodes.map((node) => node.groupIndex);
    expect(groups).toEqual([...groups].sort((a, b) => a - b));
  });

  it('caps the picture and says so in the legend', () => {
    /* 3 groups of 8 = 24; the picture holds 12, so the second group is cut and the third is not drawn at all. */
    const layout = neighborhoodLayout([group(0, 8), group(1, 8), group(2, 8)]);
    expect(layout.nodes).toHaveLength(NEIGHBORHOOD_MAX_NODES);
    expect(layout.legend.map((entry) => entry.linkTypeId)).toEqual(['lt-0', 'lt-1']);
    expect(layout.legend[1].shown).toBe(NEIGHBORHOOD_MAX_NODES - 8);
    expect(layout.legend[1].hasMore).toBe(true);
  });

  it('measures a Chinese label as twice a Latin one and cuts it to the box', () => {
    expect(labelUnits('abcd')).toBe(4);
    expect(labelUnits('方案A')).toBe(5);
    expect(fitLabel('short', 18)).toBe('short');
    expect(fitLabel('一二三四五六七八九十', 18)).toBe('一二三四五六七八…');
  });

  it('marks a group the API truncated with has_more', () => {
    const layout = neighborhoodLayout([group(0, 8, { has_more: true })]);
    expect(layout.legend[0].hasMore).toBe(true);
    expect(layout.legend[0].shown).toBe(8);
  });

  it('keys neighbours by link, direction and object so two relations do not collide', () => {
    const layout = neighborhoodLayout([
      group(0, 1),
      group(1, 1, { direction: 'in', objects: [{ id: 'o-0-0', label: 'same', data: {} }] }),
    ]);
    expect(new Set(layout.nodes.map((n) => n.key)).size).toBe(2);
  });
});
