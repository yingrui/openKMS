import { describe, expect, it } from "vitest";
import {
  buildOntologySchemaGraph,
  dragLogicAlong,
  graphDataForLayoutMode,
} from "./ontologySchemaGraphModel";

const objectTypes = [
  {
    id: "ot-a",
    name: "A",
    instance_count: 2,
    description: null,
    properties: {},
  },
  {
    id: "ot-b",
    name: "B",
    instance_count: 3,
    description: null,
    properties: {},
  },
] as never[];

const linkTypes = [
  {
    id: "lt-ab",
    name: "has B",
    source_object_type_id: "ot-a",
    target_object_type_id: "ot-b",
    cardinality: "many-to-one",
  },
] as never[];

const actions = [
  {
    id: "act-a",
    display_name: "Do A",
    api_name: "do_a",
    object_type_id: "ot-a",
    function_id: null,
  },
] as never[];

const functions = [
  {
    id: "fn-a",
    display_name: "Compute A",
    api_name: "compute_a",
    object_type_id: "ot-a",
    schema_relations: null,
  },
] as never[];

describe("ontology schema graph model", () => {
  it("lays logic out in one direction, to the right of the type it belongs to", () => {
    const base = buildOntologySchemaGraph(objectTypes, linkTypes);
    const graph = graphDataForLayoutMode(base, "schema", {
      showActions: true,
      showFunctions: true,
      actions,
      functions,
      linkTypes,
    });
    const at = (id: string) => graph.nodes.find((n) => n.id === id)!;
    expect(at("act-a").fx!).toBeGreaterThan(at("ot-a").fx!);
    expect(at("fn-a").fx!).toBeGreaterThan(at("ot-a").fx!);
    /* No two nodes sit on the same point, so their cards cannot cover each other. */
    const points = new Set(graph.nodes.map((n) => `${n.fx},${n.fy}`));
    expect(points.size).toBe(graph.nodes.length);
  });

  it("moves the logic block along when its object type is dragged", () => {
    const base = buildOntologySchemaGraph(objectTypes, linkTypes);
    const graph = graphDataForLayoutMode(base, "schema", {
      showActions: true,
      showFunctions: true,
      actions,
      functions,
      linkTypes,
    });
    const at = (id: string) => graph.nodes.find((n) => n.id === id)!;
    const before = {
      otB: { x: at("ot-b").fx!, y: at("ot-b").fy! },
      action: { x: at("act-a").fx!, y: at("act-a").fy! },
    };
    dragLogicAlong(graph.nodes, graph.links, "ot-a", 10, -5);
    expect(at("act-a").fx).toBe(before.action.x + 10);
    expect(at("act-a").fy).toBe(before.action.y - 5);
    /* A link-type neighbour is not part of the logic block. */
    expect(at("ot-b").fx).toBe(before.otB.x);
    expect(at("ot-b").fy).toBe(before.otB.y);
  });
});
