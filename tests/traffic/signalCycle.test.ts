import assert from "node:assert/strict";
import test from "node:test";
import type {
  ControlGroup,
  Facility,
} from "#core/algorithms/traffic/controlGroups.ts";
import type { Point, Road } from "#core/data/roads.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";

function group(node: number, point: Point): ControlGroup {
  const road: Road = {
    id: node,
    name: "test",
    lanes: 1,
    forward: 1,
    marked: false,
    points: [[point[0], point[1] + 20], point],
  };
  const edge = { road, i: 0, reverse: false, from: node + 100, to: node };
  return {
    id: String(node),
    node,
    point,
    road,
    edge,
    reverse: false,
    yaw: 0,
    lanes: [0],
    movement: "straight",
    exits: [],
    heads: [],
    scorable: true,
  };
}
const a = group(100, [0, 20]);
const b = group(200, [15, 0]);
const left = { ...a, id: "100:left", movement: "left" };
const separate = group(300, [300, 900]);
const crossing: Facility = {
  kind: "crossing",
  inferred: false,
  point: [0, 14],
  directions: [a.edge],
  observation: {
    id: "400",
    lat: 49,
    lng: 12,
    category: "crossing",
    source: "osm_node",
    value: "crossing",
    crossing: "traffic_signals",
  },
  heads: [{ mode: "bicycle", point: [0, 14], observations: [] }],
};
const groups = [a, left, b, separate];
const cycle = createSignalCycle({ groups, facilities: [crossing] }, 42);

test("signal phase boundaries, negative time, all-red clearance and repeatable pause", () => {
  const plan = cycle.plans.find((p) => p.node === 100)!;
  assert.equal(plan.slots.length, 4);
  const start = -plan.offset;
  for (const [second, expected] of [
    [0, 3],
    [0.999, 3],
    [1, 2],
    [9.999, 2],
    [10, 1],
    [12.999, 1],
    [13, 0],
    [15.999, 0],
  ] as const) {
    for (const at of [
      start + second,
      start + second + plan.period,
      start + second,
    ]) {
      assert.equal(cycle.phase(a, at), expected);
      assert.equal(cycle.phase(left, at), expected);
      assert.equal(cycle.forControl(100, 100, 0, at, 0), expected);
    }
  }
});
test("no cross traffic, crossing or bicycle release during conflicting phases", () => {
  const plan = cycle.plans.find((p) => p.node === 100)!;
  const greens = [0, 0, 0, 0];
  for (let seconds = 0; seconds < plan.period; seconds += 0.25) {
    const states = [
      cycle.phase(a, seconds),
      cycle.phase(b, seconds),
      cycle.crossing(crossing, "pedestrian", seconds),
      cycle.crossing(crossing, "bicycle", seconds),
    ];
    assert.ok(states.filter((s) => s !== 0).length <= 1);
    states.forEach((state, i) => {
      if (state === 2) greens[i] = greens[i]! + 1;
    });
  }
  assert.deepEqual(greens, [36, 36, 36, 36]);
});
test("seeded controllers run independently and do not depend on approach order", () => {
  const repeat = createSignalCycle(
    { groups: [...groups].reverse(), facilities: [crossing] },
    42,
  );
  const other = createSignalCycle({ groups, facilities: [crossing] }, 103);
  const phases = (c: typeof cycle, g: ControlGroup) =>
    Array.from({ length: 64 }, (_, i) => c.phase(g, i));
  assert.equal(cycle.plans.length, 2);
  assert.deepEqual(phases(cycle, a), phases(repeat, a));
  assert.notDeepEqual(phases(cycle, a), phases(other, a));
  assert.notDeepEqual(phases(cycle, separate), phases(cycle, a));
});
test("unverified simulated signals cannot score and wrong-facing lamps never grant green", () => {
  const unresolved = { ...b, scorable: false, reason: "missing heading" };
  const testCycle = createSignalCycle(
    { groups: [unresolved], facilities: [] },
    5,
  );
  const green = 1 - testCycle.plans[0]!.offset;
  assert.equal(testCycle.phase(unresolved, green), 2);
  assert.equal(testCycle.verified(unresolved), false);
  assert.equal(testCycle.verified(a), false);
  assert.equal(testCycle.forControl(200, 200, Math.PI, green), 0);
  assert.equal(testCycle.clockFor(200, 200, Math.PI), undefined);
  assert.equal(testCycle.clockFor(undefined, 200, 0), undefined);
  assert.equal(testCycle.forControl(200, 200, 0, green, 5), 0);
  assert.equal(testCycle.phase(unresolved, Infinity), 0);
});
