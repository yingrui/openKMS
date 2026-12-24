import { describe, expect, it } from 'vitest';
import type { ObjectLinkGroup } from '../../../data/ontologyApi';
import {
  EMPTY_GRAPH,
  LINK_CURVATURE,
  addNeighbourGroup,
  addNode,
  countEdgesByType,
  countNodesByType,
  edgeKey,
  linkCurvature,
  nodeKey,
  objectLabel,
  removeNodes,
} from './objectGraphModel';

const group = (partial: Partial<ObjectLinkGroup> = {}): ObjectLinkGroup => ({
  link_type_id: 'lt-1',
  api_name: 'lineOfScenario',
  name: 'lineOfScenario',
  direction: 'out',
  target_type_id: 't-scenario',
  target_type_name: 'AllocationScenario',
  objects: [
    { id: 'o-1', label: 'Scenario A', data: { name: 'Scenario A' } },
    { id: 'o-2', label: 'Scenario B', data: { name: 'Scenario B' } },
  ],
  count: 2,
  has_more: false,
  ...partial,
});

describe('graph keys and labels', () => {
  it('keys a node by its type and object id, an edge by link type and direction', () => {
    expect(nodeKey('t-1', 'o-1')).toBe('t-1:o-1');
    expect(edgeKey('lt-1', 'a', 'b')).not.toBe(edgeKey('lt-1', 'b', 'a'));
  });

  it('labels a node by its display property, else name, else id', () => {
    expect(objectLabel({ allocated_qty: 12, name: 'x' }, 'allocated_qty', 'o-1')).toBe('12');
    expect(objectLabel({ name: 'x' }, 'missing', 'o-1')).toBe('x');
    expect(objectLabel({}, 'allocated_qty', 'o-1')).toBe('o-1');
    expect(objectLabel(undefined, null, 'o-1')).toBe('o-1');
  });
});

describe('adding a neighbour group', () => {
  it('adds the nodes and edges in the link type’s direction (out)', () => {
    const source = nodeKey('t-line', 'l-1');
    const { graph, addedNodes, addedEdges } = addNeighbourGroup(EMPTY_GRAPH, source, group());
    expect(addedNodes).toBe(2);
    expect(addedEdges).toBe(2);
    const edge = Object.values(graph.edges).find((e) => e.target === nodeKey('t-scenario', 'o-1'));
    expect(edge).toMatchObject({ source, target: nodeKey('t-scenario', 'o-1'), name: 'lineOfScenario' });
    expect(graph.nodes[nodeKey('t-scenario', 'o-1')].label).toBe('Scenario A');
  });

  it('points the edge at the source when the relation comes in', () => {
    const source = nodeKey('t-cycle', 'c-1');
    const { graph } = addNeighbourGroup(
      EMPTY_GRAPH,
      source,
      group({ direction: 'in', target_type_id: 't-scenario', objects: [{ id: 'o-1', label: 'S', data: {} }] })
    );
    const edge = Object.values(graph.edges)[0];
    expect(edge.source).toBe(nodeKey('t-scenario', 'o-1'));
    expect(edge.target).toBe(source);
  });

  it('adds nothing twice when the same group is expanded again', () => {
    const source = nodeKey('t-line', 'l-1');
    const first = addNeighbourGroup(EMPTY_GRAPH, source, group());
    const second = addNeighbourGroup(first.graph, source, group());
    expect(second.addedNodes).toBe(0);
    expect(second.addedEdges).toBe(0);
    expect(second.graph).toBe(first.graph);
  });

  it('adds a node that is already on the canvas without touching it', () => {
    const existing = addNode(EMPTY_GRAPH, {
      key: 't-scenario:o-1',
      typeId: 't-scenario',
      objectId: 'o-1',
      label: 'kept',
      data: { kept: true },
    }).graph;
    const { graph, addedNodes } = addNeighbourGroup(
      existing,
      nodeKey('t-line', 'l-1'),
      group({ objects: [{ id: 'o-1', label: 'other', data: { name: 'other' } }] })
    );
    expect(addedNodes).toBe(0);
    expect(graph.nodes['t-scenario:o-1'].label).toBe('kept');
    expect(Object.keys(graph.edges)).toHaveLength(1);
  });
});

describe('removing and counting', () => {
  it('drops the edges that touch a removed node', () => {
    const source = nodeKey('t-line', 'l-1');
    const { graph } = addNeighbourGroup(EMPTY_GRAPH, source, group());
    const after = removeNodes(graph, [source]);
    expect(Object.keys(after.nodes)).toHaveLength(2);
    expect(Object.keys(after.edges)).toHaveLength(0);
  });

  it('counts nodes per type and edges per link type', () => {
    const { graph } = addNeighbourGroup(EMPTY_GRAPH, nodeKey('t-line', 'l-1'), group());
    expect(countNodesByType(graph)).toEqual([{ typeId: 't-scenario', count: 2 }]);
    expect(countEdgesByType(graph)).toEqual([
      { linkTypeId: 'lt-1', name: 'lineOfScenario', count: 2 },
    ]);
  });
});

describe('bending parallel links apart', () => {
  it('draws a lone link straight', () => {
    expect(linkCurvature(0, 1)).toBe(0);
  });

  it('fans two parallel links to opposite sides', () => {
    expect(linkCurvature(0, 2)).toBe(-LINK_CURVATURE);
    expect(linkCurvature(1, 2)).toBe(LINK_CURVATURE);
  });

  it('pushes a third and fourth further out', () => {
    expect([0, 1, 2, 3].map((index) => linkCurvature(index, 4))).toEqual([
      -LINK_CURVATURE,
      LINK_CURVATURE,
      -2 * LINK_CURVATURE,
      2 * LINK_CURVATURE,
    ]);
  });

  it('flips the sign for a link pointing the other way, so it still fans away', () => {
    /* A→B at −0.15 bends left of A→B; B→A at +0.15 also bends left of A→B — so a reversed pair needs the other sign. */
    expect(linkCurvature(1, 2, true)).toBe(-LINK_CURVATURE);
    expect(linkCurvature(1, 2, false)).toBe(LINK_CURVATURE);
  });
});
