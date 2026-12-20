import test from "node:test";
import assert from "node:assert/strict";
import { buildRouting } from "#core/algorithms/roads/routing.ts";
import type { Tags, Road } from "#core/data/roads.ts";
import { routingData } from "../../scripts/export/routing.ts";

function road(id: number, nodeIds: number[], kind = "residential"): Road {
  return {
    id,
    nodeIds,
    name: "Way " + id,
    kind,
    points: nodeIds.map((n) => [n, 0]),
    lanes: 1,
    forward: 1,
    marked: false,
  };
}
const way = (id: number, tags: Tags) => ({ kind: "way" as const, id, tags });
function relation(id: number, tags: Tags, viaType = "node") {
  return {
    id,
    kind: "relation" as const,
    tags,
    members: [
      { role: "from", type: "way", ref: 10 },
      { role: "via", type: viaType, ref: 2 },
      { role: "to", type: "way", ref: 20 },
    ],
  };
}

test("motorcar access uses vehicle specificity and shares a single service lane", () => {
  const roads = [
    road(1, [1, 2], "service"),
    road(2, [2, 3], "service"),
    road(3, [3, 4], "pedestrian"),
    road(4, [4, 5]),
    road(5, [5, 6]),
    road(6, [6, 7]),
    road(7, [7, 8]),
  ];
  const data = routingData(roads, [
    way(2, { access: "private" }),
    way(4, { vehicle: "yes", motorcar: "no" }),
    way(5, { access: "no", motor_vehicle: "yes" }),
    way(6, { motor_vehicle: "destination" }),
    way(7, { "motor_vehicle:conditional": "no @ (Mo-Fr)" }),
  ]);
  const graph = buildRouting(roads, data);
  assert.deepEqual(
    graph.edges.map((e) => [e.from, e.to]),
    [
      [1, 2],
      [2, 1],
      [5, 6],
      [6, 5],
    ],
  );
  assert.ok(graph.allows(1, true));
  assert.deepEqual(
    graph.unsupported.map((u) => u.id),
    [7],
  );
});

test("normalized -1 ways retain source-relative access and segment indices", () => {
  const roads = [
    road(1, [1, 2]),
    road(2, [4, 3, 2]),
    road(3, [4, 5]),
    road(4, [6, 7]),
  ];
  const graph = buildRouting(
    roads,
    routingData(roads, [
      way(1, { oneway: "yes" }),
      way(2, { oneway: "-1", "motorcar:forward": "no" }),
      way(3, { "motorcar:forward": "no" }),
      way(4, { oneway: "alternating" }),
    ]),
  );
  assert.deepEqual(
    graph.edges.map((e) => [e.from, e.to, e.i, e.reverse]),
    [
      [1, 2, 0, false],
      [4, 3, 0, false],
      [3, 2, 1, false],
      [5, 4, 0, true],
    ],
  );
  assert.equal(graph.allows(2, true), false);
  assert.deepEqual(
    graph.unsupported.map((u) => u.id),
    [4],
  );
});

test("only and no restrictions apply to the specified approach at the via node", () => {
  const roads = [road(10, [1, 2]), road(20, [2, 3]), road(30, [2, 4])];
  function exits(tags: Tags, from = 1) {
    const graph = buildRouting(roads, routingData(roads, [relation(42, tags)]));
    return graph
      .successors(graph.edges.find((e) => e.from === from && e.to === 2)!)
      .map((e) => e.to);
  }
  assert.deepEqual(
    exits({ restriction: "no_left_turn", except: "bicycle" }),
    [4],
  );
  assert.deepEqual(exits({ "restriction:motorcar": "only_right_turn" }), [3]);
  assert.deepEqual(exits({ restriction: "only_left_turn" }, 4), [1, 3]);
  assert.deepEqual(
    exits({ restriction: "no_left_turn", except: "psv;motorcar" }),
    [3, 4],
  );
  assert.deepEqual(exits({ "restriction:bicycle": "only_right_turn" }), [3, 4]);
});

test("a same-way U-turn restriction distinguishes reversing from continuing", () => {
  const roads = [road(10, [1, 2, 3])];
  for (const [restriction, expected] of [
    ["no_u_turn", 3],
    ["only_u_turn", 1],
  ] as const) {
    const r = relation(42, { restriction });
    r.members[2]!.ref = 10;
    const graph = buildRouting(roads, routingData(roads, [r]));
    assert.deepEqual(
      graph.successors(graph.edges[0]!).map((e) => e.to),
      [expected],
    );
  }
});

test("unsupported conditions and missing relation members stay visible for review", () => {
  const roads = [road(10, [1, 2]), road(20, [2, 3])];
  const data = routingData(roads, [
    relation(1, { "restriction:conditional": "no_left_turn @ (Mo-Fr)" }),
    relation(2, { restriction: "no_left_turn" }, "way"),
    { ...relation(3, { restriction: "no_right_turn" }), members: [] },
    relation(4, { restriction: "no_u_turn" }),
  ]);
  assert.deepEqual(
    data.restrictions.map((r) => r.id),
    [4],
  );
  assert.deepEqual(
    data.unsupported.map((r) => r.id),
    [1, 2, 3],
  );
  assert.deepEqual(data.unsupported[1]?.wayIds, [10, 2, 20]);
});

test("layers only join through shared endpoints, never interior crossings or proximity", () => {
  const bridge = { ...road(1, [1, 2, 3]), bridge: true };
  const underneath = road(2, [2, 4]);
  const surface = road(3, [3, 5]);
  const unrelated = { ...road(4, [6, 7]), points: surface.points };
  const roads = [bridge, underneath, surface, unrelated];
  const graph = buildRouting(roads, routingData(roads, []));
  const next = (node: number) =>
    graph
      .successors(graph.edges.find((e) => e.from === node && !e.reverse)!)
      .map((e) => e.to);
  assert.deepEqual(next(1), [3]);
  assert.deepEqual(next(2), [5]);
});
