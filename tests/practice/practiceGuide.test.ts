import assert from "node:assert/strict";
import test from "node:test";
import { practiceGuide } from "#core/practice/practiceGuide.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { bearing, distance, move } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point, Road } from "#core/data/roads.ts";

const net = roadNetwork(practiceMap().city);
const guide = practiceGuide(net);
const [south, north, across, outer, ring] = net.roads as [
  Road,
  Road,
  Road,
  Road,
  Road,
];
const west = -Math.PI / 2;

function check(p: Point, yaw: number, road: Road, instruction: RegExp) {
  const { direction, path } = guide(p, yaw, road);
  assert.match(direction, instruction);
  assert.ok(distance(path[0]!, p) < 4);
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!,
      b = path[i]!,
      d = distance(a, b);
    assert.ok(d > 0);
    for (let s = 0; s < d; s += 1)
      assert.ok(net.nearest(move(a, bearing(a, b), s)).gap < 0);
    length += d;
  }
  assert.ok(Math.abs(length - 70) < 1e-5);
  return path.at(-1)!;
}

test("the two passes through the same crossing continue on different streets", () => {
  const center = south.points.at(-1)!;
  const straight = check(move(center, 0, -12, 1.75), 0, south, /直行/);
  const back = check(move(center, west, -12, 1.75), west, across, /直行/);
  assert.ok(straight[1] < center[1] && back[0] < center[0]);
});

test("the preview turns right at STOP and uses the first roundabout exit", () => {
  check([3.3, -25], 0, north, /合流/);
  const stop = net.controls.find((c) => c.stop)!;
  const afterStop = check(stop.point, stop.yaw, stop.road, /右转/);
  assert.ok(afterStop[0] > stop.point[0]);
  const entry = outer.points[0]!;
  const afterRing = check(
    move(entry, Math.PI, -10),
    Math.PI,
    outer,
    /第一出口/,
  );
  assert.ok(afterRing[0] < across.points.at(-1)![0]);
  const i = ring.points.findIndex((p) => distance(p, entry) < 1e-4);
  check(
    ring.points[i + 1]!,
    bearing(ring.points[i + 1]!, ring.points[i + 2]!),
    ring,
    /第一出口/,
  );
});

test("the zebra and both left turns lead back to the northbound approach", () => {
  check(move(net.crossings[0]!.point, west, -6), west, across, /斑马线/);
  const junction = across.points[0]!;
  const afterWest = check(move(junction, west, -10), west, across, /左转/);
  assert.ok(afterWest[1] > junction[1]);
  const bottom = south.points[0]!;
  const afterSouth = check(move(bottom, -west, -10), -west, outer, /左转/);
  assert.ok(afterSouth[1] < bottom[1]);
});

test("opposite and off-course driving hide the path without losing the next match", () => {
  const p = move(south.points.at(-1)!, 0, -20);
  const before = guide(p, 0, south);
  for (const off of [
    guide(p, Math.PI, south),
    guide(move(p, 0, 0, 12), 0, south),
  ]) {
    assert.equal(off.direction, "自由驾驶");
    assert.deepEqual(off.path, []);
  }
  assert.deepEqual(guide(p, 0, south), before);
});

test("street previews guide the driver onto the selected street without jumping back to the start", () => {
  const stone = practiceGuide(net, "stone");
  const route = stone([-80, -1.75], west, across);
  assert.match(route.direction, /直行进入石板巷/);
  assert.ok(distance(route.path.at(-1)!, [-150, 0]) < 1e-6);
  const end = stone([-216, -1.4], west, net.roads[9]!);
  assert.ok(distance(end.path.at(-1)!, [-224, 0]) < 1e-6);
  const garden = practiceGuide(net, "garden")(
    [-146, 61.75],
    -west,
    net.roads[6]!,
  );
  assert.match(garden.direction, /直行进入花园街/);
  assert.ok(garden.path.at(-1)![0] > -116);
  const alley = practiceGuide(net, "alley")([88, -117.75], west, outer);
  assert.match(alley.direction, /右转进入月牙巷/);
  assert.ok(alley.path.at(-1)![1] < -116);
});
