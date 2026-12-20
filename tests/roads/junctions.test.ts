import assert from "node:assert/strict";
import test from "node:test";
import { buildJunctions } from "#core/algorithms/roads/junctions.ts";
import { buildRouting } from "#core/algorithms/roads/routing.ts";
import type { RoutingData, Point, Road } from "#core/data/roads.ts";
import fixture from "../fixtures/driving-roads.json" with { type: "json" };

const roads = fixture as Road[];
const empty: RoutingData = { ways: {}, restrictions: [], unsupported: [] };
function arm(id: number, to: Point, from = 1, start: Point = [0, 0]): Road {
  return {
    id,
    name: String(id),
    lanes: 2,
    forward: 1,
    marked: true,
    points: [start, to],
    nodeIds: [from, id],
  };
}
const north = arm(2, [0, -15]),
  east = arm(3, [15, 0]),
  south = arm(4, [0, 15]),
  west = arm(5, [-15, 0]);

test("the approach determines turn direction and legal exits at a T", () => {
  const graph = buildRouting([north, south, east], {
    ...empty,
    restrictions: [{ id: 10, from: 2, via: 1, to: 3, rule: "no_left_turn" }],
  });
  const j = buildJunctions(graph);
  const incoming = j.edge(2, 0, true)!;
  assert.equal(j.at(2, 0, true)?.kind, "t");
  assert.deepEqual(
    j.at(2, 0, true)?.exits.map((e) => e.to),
    [4],
  );
  assert.equal(j.movement(incoming, j.edge(3, 0)!), "unknown");
  assert.equal(j.movement(incoming, j.edge(4, 0)!), "straight");
  assert.equal(j.movement(j.edge(4, 0, true)!, j.edge(3, 0)!), "right");
  assert.equal(j.movement(j.edge(3, 0, true)!, j.edge(4, 0)!), "left");
  const bend = buildJunctions(buildRouting([north, east], empty));
  assert.equal(bend.movement(bend.edge(2, 0, true)!, bend.edge(3, 0)!), "bend");
});

test("junction shape uses physical arms and OSM mini roundabout IDs", () => {
  const arms = [north, east, south, west];
  const graph = buildRouting(arms, empty);
  assert.equal(buildJunctions(graph).at(2, 0, true)?.kind, "cross");
  const multi = buildJunctions(
    buildRouting([...arms, arm(6, [15, 15])], empty),
  );
  assert.equal(multi.at(2, 0, true)?.kind, "multi");
  const mini = buildJunctions(graph, [
    {
      id: "1",
      source: "osm_node",
      category: "mini_roundabout",
      value: "",
      lat: 0,
      lng: 0,
    },
  ]);
  assert.equal(mini.at(2, 0, true)?.kind, "mini");
  assert.equal(mini.rings.length, 0);
});

test("Y forks remain unresolved and a nonconnecting bridge adds no arms", () => {
  const fork = buildJunctions(
    buildRouting([north, arm(3, [15, 9]), arm(4, [-15, 9])], empty),
  );
  assert.equal(fork.at(2, 0, true)?.kind, "unknown");
  assert.equal(
    fork.movement(fork.edge(2, 0, true)!, fork.edge(3, 0)!),
    "unknown",
  );
  const bridge: Road = {
    ...east,
    bridge: true,
    points: [
      [15, 0],
      [0, 0],
      [-15, 0],
    ],
    nodeIds: [3, 1, 5],
  };
  const j = buildJunctions(buildRouting([north, south, bridge], empty));
  assert.equal(j.at(2, 0, true), undefined);
  assert.equal(j.at(3, 0), undefined);
});

test("one-way carriageways across a short median retain separate node IDs", () => {
  const a = { ...east, name: "Main" };
  const b = { ...arm(6, [-15, -15], 2, [0, -15]), name: "Main" };
  const graph = buildRouting(
    [a, b, north, south, west, arm(7, [0, -30], 2, [0, -15])],
    { ...empty, ways: { 3: { oneway: "yes" }, 6: { oneway: "yes" } } },
  );
  const j = buildJunctions(graph);
  assert.equal(j.at(4, 0, true)?.kind, "split");
  assert.equal(j.at(4, 0, true)?.node, 1);
  assert.equal(j.at(2, 0)?.node, 2);
  assert.equal(j.at(3, 0, true), undefined);
});

test("Hunsrückstraße follows all ten segments and leaves via the reverse approach", () => {
  const j = buildJunctions(buildRouting(roads, empty));
  const ring = j.at(1084459486, 0)?.ring!;
  assert.equal(ring.closed, true);
  assert.deepEqual(
    ring.nodes,
    roads.find((r) => r.id === 28923694)!.nodeIds!.slice(0, -1),
  );
  const first = j.edge(28923694, 0)!;
  const last = j.edge(28923694, 9)!;
  assert.equal(j.movement(ring.entrances[0]!, first), "ring-entry");
  assert.equal(j.movement(last, first), "ring-stay");
  assert.equal(j.movement(last, ring.exits[0]!), "ring-exit");
  assert.equal(ring.exits[0]!.reverse, true);
});

test("split Hunsrückstraße orders ports by travel even with shuffled ways", () => {
  // Split the real geometry at its service connections. Synthetic IDs and
  // stub approaches test travel order without implying public driving access.
  const loop = roads.find((r) => r.id === 28923694)!;
  const part = (id: number, start: number, end: number) => ({
    ...loop,
    id,
    points: loop.points.slice(start, end + 1),
    nodeIds: loop.nodeIds!.slice(start, end + 1),
  });
  const parts = [part(2, 0, 3), part(3, 3, 4), part(1, 4, 10)];
  const legs = [
    arm(6, [-1445, -1440], 3997635895, loop.points[4]),
    roads.find((r) => r.id === 1084459486)!,
    arm(7, [-1424, -1443], 3619023952, loop.points[3]),
  ];
  const j = buildJunctions(
    buildRouting([parts[0]!, parts[2]!, parts[1]!, ...legs], empty),
  );
  const ring = j.rings[0]!;
  assert.equal(ring.closed, true);
  assert.deepEqual(ring.ways, [2, 3, 1]);
  assert.deepEqual(
    ring.exits.map((e) => e.to),
    [9937598830, 7, 6],
  );
  assert.deepEqual(
    ring.entrances.map((e) => e.from),
    [9937598830, 7, 6],
  );
  assert.equal(j.at(2, 0)?.node, 3619023952);
  assert.equal(j.movement(j.edge(2, 2)!, j.edge(3, 0)!), "ring-stay");
  const broken = buildJunctions(
    buildRouting([...parts.slice(0, 2), ...legs], empty),
  );
  assert.equal(broken.rings[0]?.closed, false);
  assert.equal(broken.at(2, 0)?.kind, "unknown");
  assert.equal(
    broken.movement(broken.edge(2, 2)!, broken.edge(3, 0)!),
    "unknown",
  );
});

test("A 93 ramps need directed evidence for entry and exit", () => {
  const j = buildJunctions(
    buildRouting(roads, {
      ...empty,
      ways: { 16956896: { oneway: "yes" }, 4051450: { oneway: "yes" } },
    }),
  );
  assert.equal(j.at(16956896, 0)?.kind, "motorway-entry");
  assert.equal(j.at(365968092, 0)?.kind, "motorway-exit");
  assert.equal(
    j.movement(j.edge(16956896, 7)!, j.edge(308799832, 0)!),
    "motorway-entry",
  );
  assert.equal(
    j.movement(j.edge(365968092, 1)!, j.edge(4051450, 0)!),
    "motorway-exit",
  );
  assert.equal(
    buildJunctions(buildRouting(roads, empty)).at(16956896, 0)?.kind,
    "unknown",
  );
});
