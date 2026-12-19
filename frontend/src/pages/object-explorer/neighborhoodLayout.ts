/* The star around one object: the hub in the middle, its neighbours on a ring grouped by link type.
 *
 * Pure geometry so it can be tested without a canvas. The layout is a star on purpose — every neighbour is one hop
 * from the object being read, so there is no tension for a force simulation to resolve and a fixed ring is both
 * truthful and legible (the same reason the rule-results graph is drawn rather than simulated).
 */
import type { ObjectLinkGroup } from '../../data/ontologyApi';

/** How many neighbours one picture holds. The panel's list below keeps every group. */
export const NEIGHBORHOOD_MAX_NODES = 12;
/** Per link group, so one wide group cannot push the others off the picture. */
export const NEIGHBORHOOD_PER_GROUP = 8;

/**
 * A label measured in Latin-character widths: a CJK glyph is about twice as wide as a Latin one at the same font
 * size, so truncating by character count lets Chinese names overlap their boxes while Latin ones look sparse.
 */
export function labelUnits(label: string): number {
  let units = 0;
  for (const ch of label) units += ch.charCodeAt(0) > 0x2e80 ? 2 : 1;
  return units;
}

/** Cut a label to the width its box can hold, ending in `…`. */
export function fitLabel(label: string, maxUnits: number): string {
  if (labelUnits(label) <= maxUnits) return label;
  let units = 0;
  let out = '';
  for (const ch of label) {
    const width = ch.charCodeAt(0) > 0x2e80 ? 2 : 1;
    if (units + width > maxUnits - 1) break;
    units += width;
    out += ch;
  }
  return `${out}…`;
}

export const NEIGHBORHOOD_WIDTH = 720;
export const NEIGHBORHOOD_HEIGHT = 420;

export type NeighborhoodNode = {
  key: string;
  objectId: string;
  typeId: string;
  label: string;
  groupIndex: number;
  x: number;
  y: number;
};

export type NeighborhoodLegendGroup = {
  groupIndex: number;
  linkTypeId: string;
  name: string;
  direction: 'in' | 'out';
  targetTypeName: string;
  /** How many of this group's objects the ring shows. */
  shown: number;
  /** The API said there were more than it returned. */
  hasMore: boolean;
};

export type NeighborhoodLayout = {
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  /** Half-width and half-height of the ellipse the neighbours sit on. */
  radiusX: number;
  radiusY: number;
  nodes: NeighborhoodNode[];
  legend: NeighborhoodLegendGroup[];
};

export function neighborhoodLayout(groups: ObjectLinkGroup[]): NeighborhoodLayout {
  const width = NEIGHBORHOOD_WIDTH;
  const height = NEIGHBORHOOD_HEIGHT;
  const centerX = width / 2;
  const centerY = height / 2;
  const radiusX = width / 2 - 66;
  const radiusY = height / 2 - 40;

  const nodes: NeighborhoodNode[] = [];
  const legend: NeighborhoodLegendGroup[] = [];

  groups.forEach((group, groupIndex) => {
    const drawn: { objectId: string; typeId: string; label: string }[] = [];
    for (const linked of group.objects.slice(0, NEIGHBORHOOD_PER_GROUP)) {
      if (nodes.length + drawn.length >= NEIGHBORHOOD_MAX_NODES) break;
      drawn.push({
        objectId: linked.id,
        typeId: group.target_type_id,
        label: linked.label || linked.id,
      });
    }
    if (drawn.length === 0) return;
    legend.push({
      groupIndex,
      linkTypeId: group.link_type_id,
      name: group.name,
      direction: group.direction === 'in' ? 'in' : 'out',
      targetTypeName: group.target_type_name,
      shown: drawn.length,
      hasMore: group.has_more || drawn.length < group.objects.length,
    });
    drawn.forEach((entry) => {
      nodes.push({
        key: `${group.link_type_id}:${group.direction}:${entry.objectId}`,
        ...entry,
        groupIndex,
        x: centerX,
        y: centerY,
      });
    });
  });

  const n = nodes.length;
  nodes.forEach((node, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / Math.max(n, 1);
    node.x = centerX + radiusX * Math.cos(angle);
    node.y = centerY + radiusY * Math.sin(angle);
  });

  return { width, height, centerX, centerY, radiusX, radiusY, nodes, legend };
}
