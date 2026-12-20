import assert from "node:assert/strict";
import test from "node:test";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import type { MapData, Road } from "#core/data/roads.ts";
import type { Traffic, Observation } from "#core/data/traffic.ts";

// A northbound approach with a crossing, a three-lane signal and three exits.
const incoming: Road = {
  id: 11,
  name: "Approach",
  lanes: 3,
  forward: 3,
  marked: true,
  nodeIds: [10, 1, 2, 3],
  points: [
    [0, 50],
    [0, 30],
    [0, 10],
    [0, 0],
  ],
  turn: ["left", "left;through", "right"],
};
function exit(id: number, x: number, z: number): Road {
  return {
    id,
    name: "Exit " + id,
    lanes: 1,
    forward: 1,
    marked: false,
    nodeIds: [3, id],
    points: [
      [0, 0],
      [x, z],
    ],
  };
}
const city: MapData = {
  roads: [incoming, exit(12, -30, 0), exit(13, 0, -30), exit(14, 30, 0)],
  heights: [
    [330, 330],
    [330, 330],
  ],
  routing: {
    ways: {
      11: { oneway: "yes" },
      12: { oneway: "yes" },
      13: { oneway: "yes" },
      14: { oneway: "yes" },
    },
    restrictions: [],
    unsupported: [],
  },
};
function node(id: string, category: string, z: number): Observation {
  return {
    id,
    category,
    source: "osm_node",
    value: category,
    lat: 49.028 - z / 111195,
    lng: 12.13,
    ways: [{ way: 11, reverse: false }],
  };
}
const signal = node("2", "signal_node", 10);
const crossing = node("1", "crossing", 30);
function light(
  id: string,
  movement?: Observation["movement"],
  heading = 0,
): Observation {
  return {
    ...signal,
    id,
    source: "mapillary_point",
    category: "signal_head",
    value: "object--traffic-light--general-upright-front",
    movement,
    heading,
  };
}
function build(observations: Observation[]) {
  const traffic: Traffic = { signs: [], lamps: [], observations };
  const model = approachMap(city, traffic);
  return buildControlGroups(model, traffic);
}

test("duplicate views do not multiply controls, lane and exit assignments follow the approach", () => {
  const front = light("first", "right");
  const second = { ...front, id: "second", lng: front.lng + 0.5 / 72945 };
  const controls = build([signal, front, second, light("left", "left")]);
  assert.equal(controls.heads.length, 2);
  assert.equal(controls.groups.length, 3);
  assert.deepEqual(
    controls.groups.map((g) => [
      g.movement,
      g.lanes,
      g.exits.map((e) => e.road.id),
    ]),
    [
      ["left", [0, 1], [12]],
      ["straight", [1], [13]],
      ["right", [2], [14]],
    ],
  );
  assert.equal(controls.groups[2]!.heads[0]!.observations.length, 2);
  assert.equal(controls.canScore(2, 11, false, 2, "right"), true);
  assert.equal(controls.canScore(2, 11, true, 2, "right"), false);
  assert.equal(controls.canScore(2, 11, false, 0, "right"), false);
  assert.equal(controls.canScore(2, 11, false, 1), false);
  assert.equal(controls.canScore(2, 11, false, 1, "straight"), false);
  assert.equal(controls.forEdge(controls.groups[0]!.edge).length, 3);
});
test("wrong direction, uncertain heading and general lights on turn lanes cannot score", () => {
  const wrong = light("wrong", "right", 180);
  const unknown = { ...light("unknown", "right"), heading: undefined };
  const general = light("general");
  const controls = build([signal, wrong, unknown, general]);
  assert.ok(controls.groups.every((g) => !g.scorable && g.heads.length === 0));
  for (const o of [wrong, unknown, general])
    assert.ok(controls.unresolved.some((r) => r.observation === o));
  assert.match(controls.describeObservation(wrong), /冲突/);
  assert.match(controls.describeNode(2), /缺少匹配灯头/);
});
test("a crossing separates pedestrians and cyclists from motor traffic", () => {
  const lightUser = (user: string) => ({
    ...light(user),
    lat: crossing.lat,
    value: "object--traffic-light--" + user + "-front",
  });
  const controls = build([
    crossing,
    signal,
    lightUser("pedestrians"),
    lightUser("cyclists"),
  ]);
  const facility = controls.facilities[0]!;
  assert.equal(facility.kind, "crossing");
  assert.deepEqual(
    facility.directions.map((e) => [e.from, e.to]),
    [[10, 1]],
  );
  assert.deepEqual(
    facility.heads.map((h) => h.mode),
    ["pedestrian", "bicycle"],
  );
  assert.ok(controls.groups.every((g) => !g.scorable));
});
test("a give-way node estimates a line, while a mismatched marking remains unresolved", () => {
  const giveWay = node("1", "give_way", 30);
  const line = {
    ...light("line"),
    category: "marking",
    value: "marking--discrete--stop-line",
  };
  const opposite = { ...line, id: "opposite", heading: 180 };
  const controls = build([giveWay, signal, line, opposite]);
  const [estimated, matched, unmatched] = controls.facilities;
  assert.equal(estimated!.kind, "yield-line");
  assert.equal(estimated!.inferred, true);
  assert.equal(estimated!.directions[0]!.reverse, false);
  assert.equal(matched!.inferred, false);
  assert.deepEqual(
    matched!.directions.map((e) => e.to),
    [2],
  );
  assert.equal(unmatched!.directions.length, 0);
  assert.ok(unmatched!.reason);
});
