import { describe, expect, it } from 'vitest';
import type { LinkTypeResponse, ObjectTypeResponse } from '../../data/ontologyApi';
import { buildCypher, resultToGraph } from './exploreCypher';

const type = (partial: Partial<ObjectTypeResponse> & { id: string; name: string }): ObjectTypeResponse =>
  ({ properties: [], instance_count: 0, created_at: '', updated_at: '', ...partial }) as ObjectTypeResponse;

const link = (
  partial: Partial<LinkTypeResponse> & {
    id: string;
    name: string;
    source_object_type_id: string;
    target_object_type_id: string;
  }
): LinkTypeResponse =>
  ({ cardinality: 'one-to-many', link_count: 0, created_at: '', updated_at: '', ...partial }) as LinkTypeResponse;

const allocationLine = type({
  id: 't-line',
  name: 'AllocationLine',
  neo4j_label: 'allocationLine',
  display_property: 'allocated_qty',
});
const scenario = type({ id: 't-story', name: 'AllocationScenario', neo4j_label: 'AllocationScenario' });
const distributor = type({ id: 't-dist', name: 'Distributor', neo4j_label: 'Distributor' });
const product = type({ id: 't-prod', name: '毛利产品', neo4j_label: 'MarginProduct', display_property: 'name' });
const allTypes = [allocationLine, scenario, distributor, product];

const lineOfScenario = link({
  id: 'l-1',
  name: 'lineOfScenario',
  neo4j_rel_type: 'lineOfScenario',
  source_object_type_id: 't-line',
  target_object_type_id: 't-story',
  source_object_type_name: 'AllocationLine',
  target_object_type_name: 'AllocationScenario',
});
const allocates = link({
  id: 'l-2',
  name: 'allocates',
  neo4j_rel_type: 'allocates',
  source_object_type_id: 't-story',
  target_object_type_id: 't-dist',
  source_object_type_name: 'AllocationScenario',
  target_object_type_name: 'Distributor',
});
const priceToMarket = link({
  id: 'l-3',
  name: '价盘作用于市场',
  neo4j_rel_type: 'MarginPolicyAppliesToMarket',
  source_object_type_id: 't-prod',
  target_object_type_id: 't-dist',
});

describe('the Cypher the selection writes', () => {
  it('uses the stored node label, not one derived from the display name', () => {
    /* `AllocationLine` matches nothing (the label is `allocationLine`); `毛利产品` becomes `____`. */
    expect(buildCypher([allocationLine], [], allTypes)).toContain('MATCH (a:allocationLine)');
    expect(buildCypher([product], [], allTypes)).toContain('MATCH (a:MarginProduct)');
    expect(buildCypher([product], [], allTypes)).not.toContain('____');
  });

  it('uses the stored relationship type', () => {
    const cypher = buildCypher([], [priceToMarket], allTypes);
    expect(cypher).toContain(':MarginPolicyAppliesToMarket]');
    expect(cypher).not.toContain('_______');
  });

  it('chains two links that meet at a type into one path', () => {
    const cypher = buildCypher([], [lineOfScenario, allocates], allTypes);
    expect(cypher).toContain(
      'MATCH (a:allocationLine)-[r0:lineOfScenario]->(b:AllocationScenario)-[r1:allocates]->(c:Distributor)'
    );
    expect(cypher).toContain('RETURN a, r0, b, r1, c');
    expect(cypher).not.toContain('UNION');
  });

  it('unions links that meet at no type instead of crossing them', () => {
    /* `MATCH (a)-[r0]->(b), (c)-[r1]->(d)` is a Cartesian product; every branch keeps columns a, r, b. */
    const cypher = buildCypher([], [lineOfScenario, priceToMarket], allTypes);
    expect(cypher).not.toMatch(/\],\s*\(/);
    const branches = cypher.split('\nUNION\n');
    expect(branches).toHaveLength(2);
    for (const branch of branches) expect(branch).toContain('RETURN a, r, b');
  });

  it('returns each selected object type on its own branch', () => {
    const cypher = buildCypher([allocationLine, product], [], allTypes);
    expect(cypher).toContain('MATCH (a:allocationLine)');
    expect(cypher).toContain('MATCH (a:MarginProduct)');
    expect(cypher.split('\nUNION\n')).toHaveLength(2);
  });
});

describe('the graph the rows describe', () => {
  const node = (id: string, label: string, props: Record<string, unknown> = {}) => ({
    _id: id,
    _labels: [label],
    ...props,
  });
  const rel = (id: string, type: string, start: string, end: string) => ({
    _id: id,
    _type: type,
    _start: start,
    _end: end,
  });

  it('takes node identity, type and label from the returned node', () => {
    const result = {
      columns: ['a'],
      rows: [
        { a: node('4:1', 'allocationLine', { id: 'x', allocated_qty: 42 }) },
        { a: node('4:1', 'allocationLine', { id: 'x', allocated_qty: 42 }) },
        { a: node('4:2', 'MarginProduct', { sku: 'S1', name: '甲产品' }) },
      ],
    };
    const graph = resultToGraph(result, allTypes, [lineOfScenario, allocates, priceToMarket], '?');
    expect(graph.nodes).toHaveLength(2);
    const line = graph.nodes.find((n) => n.id === '4:1')!;
    expect(line.objectTypeId).toBe('t-line');
    expect(line.name).toBe('42');
    expect(graph.nodes.find((n) => n.id === '4:2')!.objectTypeId).toBe('t-prod');
  });

  it('reads edges from relationships, whatever order the columns come in', () => {
    const a = node('4:1', 'allocationLine', { id: 'x' });
    const b = node('4:2', 'AllocationScenario', { id: 'y', name: '方案 A' });
    const r = rel('5:1', 'lineOfScenario', '4:1', '4:2');
    const graph = resultToGraph(
      { columns: ['b', 'r', 'a'], rows: [{ b, r, a }] },
      allTypes,
      [lineOfScenario],
      '?'
    );
    expect(graph.links).toHaveLength(1);
    expect(graph.links[0]).toMatchObject({
      source: '4:1',
      target: '4:2',
      linkTypeId: 'l-1',
      label: 'lineOfScenario',
    });
  });

  it('reads nodes and edges out of a returned path', () => {
    const a = node('4:1', 'allocationLine', { id: 'x' });
    const b = node('4:2', 'AllocationScenario', { id: 'y', name: '方案 A' });
    const r = rel('5:1', 'lineOfScenario', '4:1', '4:2');
    const graph = resultToGraph(
      { columns: ['p'], rows: [{ p: { _nodes: [a, b], _relationships: [r] } }] },
      allTypes,
      [lineOfScenario],
      '?'
    );
    expect(graph.nodes).toHaveLength(2);
    expect(graph.links).toHaveLength(1);
  });

  it('still draws an edge when only the relationship was returned', () => {
    const graph = resultToGraph(
      { columns: ['r'], rows: [{ r: rel('5:1', 'lineOfScenario', '4:1', '4:2') }] },
      allTypes,
      [lineOfScenario],
      '?'
    );
    expect(graph.nodes).toHaveLength(2);
    expect(graph.links).toHaveLength(1);
  });

  it('keeps an unknown relationship type rather than dropping the edge', () => {
    const a = node('4:1', 'allocationLine', { id: 'x' });
    const b = node('4:2', 'AllocationScenario', { id: 'y' });
    const graph = resultToGraph(
      {
        columns: ['a', 'r', 'b'],
        rows: [{ a, b, r: rel('5:9', 'someOtherRel', '4:1', '4:2') }],
      },
      allTypes,
      [lineOfScenario],
      '?'
    );
    expect(graph.links[0].label).toBe('someOtherRel');
  });
});
