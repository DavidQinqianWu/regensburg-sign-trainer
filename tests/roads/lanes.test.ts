import test from "node:test";
import assert from "node:assert/strict";
import {
  isZebra,
  laneConnections,
  laneWidth,
  lanesFor,
  parseLanes,
  pathType,
  roadWidth,
  sidePaths,
} from "#core/algorithms/roads/lanes.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Road, Tags } from "#core/data/roads.ts";
import { buildRouting } from "#core/algorithms/roads/routing.ts";
import { laneArrows, zebraOffsets } from "#core/algorithms/roads/roadPaint.ts";
import { buildJunctions } from "#core/algorithms/roads/junctions.ts";
import { createRoadCutaway } from "#core/algorithms/roads/roadVisibility.ts";

function street(tags: Tags): Road {
  return {
    id: 1,
    name: "Main",
    points: [
      [0, 30],
      [0, 0],
    ],
    nodeIds: [10, 20],
    ...parseLanes(tags),
  };
}
test("asymmetric lanes have travel-relative offsets, arrows and source evidence", () => {
  const road = street({
    lanes: "3",
    "lanes:backward": "2",
    width: "9 m",
    "turn:lanes:backward": "left;through|right",
  });
  assert.equal(road.profile?.countSource, "lanes");
  assert.equal(road.profile?.directionSource, "directional");
  assert.equal(road.profile?.widthSource, "width");
  assert.equal(laneWidth(road), 3);
  assert.deepEqual(
    lanesFor(road).map((l) => l.offset),
    [3],
  );
  assert.deepEqual(
    lanesFor(road, true).map((l) => [l.offset, l.turns]),
    [
      [0, ["left", "through"]],
      [3, ["right"]],
    ],
  );
  const arrows = laneArrows(road);
  assert.equal(arrows.length, 4);
  assert.deepEqual(arrows[0]!.paths, [-Math.PI / 2, 0]);
  assert.ok(Math.abs(arrows[1]!.point[0] + 3) < 1e-8);
  assert.ok(Math.abs(arrows[1]!.point[1] - 21) < 1e-8);
});
test("shared service lanes, invalid widths and missing totals retain inference", () => {
  const shared = street({ highway: "service", width: "not measured" });
  assert.equal(shared.profile?.countSource, "default");
  assert.equal(shared.profile?.widthSource, "default");
  assert.equal(lanesFor(shared, true)[0]!.offset, 0);
  assert.equal(lanesFor(shared)[0]!.offset, 0);
  const road = street({
    "turn:lanes:forward": "left|through|right",
    "turn:lanes:backward": "through",
  });
  assert.equal(road.profile?.countSource, "turns");
  assert.equal(road.lanes, 4);
  assert.equal(road.forward, 3);
  assert.equal(
    laneArrows(street({ lanes: "2", oneway: "yes", "turn:lanes": "right" }))
      .length,
    0,
  );
});
test("reverse one-way normalization swaps the roadside but preserves driver arrow order", () => {
  const r = street({
    oneway: "-1",
    lanes: "2",
    "turn:lanes:backward": "left|right",
    "cycleway:left": "lane",
    "sidewalk:right": "yes",
    width: "6",
  });
  assert.deepEqual(
    lanesFor(r).map((l) => l.turns),
    [["left"], ["right"]],
  );
  assert.deepEqual(lanesFor(r, true), []);
  assert.deepEqual(
    sidePaths(r).map((s) => [s.kind, Math.sign(s.offset)]),
    [
      ["cycleway", 1],
      ["sidewalk", -1],
    ],
  );
  assert.deepEqual(
    sidePaths(street({ sidewalk: "separate", "cycleway:both": "shared_lane" })),
    [],
  );
  assert.equal(pathType({ highway: "footway" }), "sidewalk");
  assert.equal(pathType({ highway: "cycleway" }), "cycleway");
  assert.equal(
    pathType({ highway: "path", foot: "designated", bicycle: "designated" }),
    "shared",
  );
  assert.equal(pathType({ highway: "path" }), undefined);
});
test("lane guides filter by legal successor first and arrow second", () => {
  const road = street({
    lanes: "3",
    oneway: "yes",
    "turn:lanes": "left|left;through|right",
  });
  const roads: Road[] = [
    road,
    ...(
      [
        [0, -10],
        [-10, 0],
        [10, 0],
      ] as [number, number][]
    ).map((p, i): Road => ({
      ...street({ lanes: "2" }),
      id: i + 2,
      name: String(i),
      points: [[0, 0], p],
      nodeIds: [20, 30 + i],
    })),
  ];
  const j = buildJunctions(
    buildRouting(roads, {
      ways: { 1: { oneway: "yes" } },
      unsupported: [],
      restrictions: [{ id: 10, from: 1, to: 3, via: 20, rule: "no_left_turn" }],
    }),
  );
  const links = (id: number) =>
    laneConnections(j, j.edge(1, 0)!, j.edge(id, 0)!);
  assert.deepEqual(links(2), [{ from: 1, to: 0, source: "arrow" }]);
  assert.deepEqual(links(3), []);
  assert.deepEqual(links(4), [{ from: 2, to: 0, source: "arrow" }]);
});
test("only explicit zebra evidence produces stripes and shared crossing nodes count once", () => {
  for (const crossing of [
    "",
    "marked",
    "traffic_signals",
    "unmarked",
    "uncontrolled",
  ])
    assert.equal(isZebra({ crossing }), false);
  assert.equal(isZebra({ crossing_ref: "zebra" }), true);
  assert.equal(isZebra({ "crossing:markings": "zebra" }), true);
  assert.equal(
    isZebra({ crossing_ref: "zebra", "crossing:markings": "no" }),
    false,
  );
  const road = street({ width: "6" });
  road.crossings = [{ index: 1, node: 20, zebra: true }];
  const net = roadNetwork({ roads: [road, { ...road, id: 2 }], heights: [] });
  assert.equal(net.crossings.length, 1);
  assert.deepEqual(net.crossings[0]!.point, [0, 0]);
  assert.deepEqual(zebraOffsets(road), [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5]);
});
test("terrain grade follows travel direction and cutaways use tagged width", () => {
  const road = street({ width: "10", lanes: "2" });
  const bridge = { ...road, id: 2, bridge: true };
  const net = roadNetwork({
    roads: [road],
    heights: [
      [330, 330],
      [331, 331],
    ],
    origin: [0, 0],
  });
  assert.equal(roadWidth(road), 10);
  assert.equal(net.nearest([4, 5]).gap, -1);
  const hidden = createRoadCutaway(net, [0, 5], 0);
  assert.ok(hidden([4, 5], bridge));
  assert.ok(!hidden([6, 5], bridge));
  assert.ok(Math.abs(net.grade([0, 5], 0) + 1 / 12.51573) < 1e-8);
  assert.ok(Math.abs(net.grade([0, 5], Math.PI) - 1 / 12.51573) < 1e-8);
});

test("turn-only lanes continue through intermediate shape nodes on their way", () => {
  const approach = street({ lanes: "1", oneway: "yes", "turn:lanes": "right" });
  approach.nodeIds = [10, 11, 12];
  approach.points = [
    [0, 30],
    [0, 10],
    [0, 0],
  ];
  const graph = buildRouting([approach], {
    ways: { 1: { oneway: "yes" } },
    restrictions: [],
    unsupported: [],
  });
  const j = buildJunctions(graph);
  assert.deepEqual(laneConnections(j, graph.edges[0]!, graph.edges[1]!), [
    { from: 0, to: 0, source: "inferred" },
  ]);
});
