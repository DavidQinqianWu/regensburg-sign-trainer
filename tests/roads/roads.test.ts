import assert from "node:assert/strict";
import test from "node:test";
import { move } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Road } from "#core/data/roads.ts";
import roads from "../fixtures/driving-roads.json" with { type: "json" };

// Only topology is under test. The flat height grid is a placeholder.
const net = roadNetwork({
  roads: roads as Road[],
  heights: [
    [330, 330],
    [330, 330],
  ],
});

test("Gärtnerstraße approaches the STOP against the stored way order", () => {
  const stop = net.controls.find((c) => c.node === 8171471547)!;
  assert.equal(stop.road.id, 5098134);
  assert.equal(stop.stop, true);
  assert.equal(stop.lanes, 1);
  assert.equal(Math.round((stop.yaw * 180) / Math.PI), 40);
  assert.deepEqual(stop.point, [-914.99, 456.69]);
});

test("Odessa-Ring preserves the three forward lane arrows at the signal", () => {
  const signal = net.controls.find((c) => c.node === 8220568956)!;
  assert.equal(signal.road.id, 253066923);
  assert.equal(signal.stop, false);
  assert.equal(signal.giveWay, false);
  assert.equal(Math.round((signal.yaw * 180) / Math.PI), 40);
  assert.equal(signal.lanes, 3);
  assert.deepEqual(signal.turn, ["left", "left;through", "right"]);
});

test("Hunsrückstraße approach and ring closure share a junction", () => {
  const approach = net.roads.find((r) => r.id === 1084459486)!;
  const ring = net.segments.filter((s) => s.road.id === 28923694);
  const first = ring[0]!;
  assert.equal(first.road.roundabout, true);
  assert.equal(approach.nodeIds!.at(-1), 317954217);
  assert.equal(first.road.nodeIds![0], 317954217);
  assert.equal(first.road.nodeIds!.at(-1), 317954217);
  assert.equal(ring.length, 10);
  assert.deepEqual(ring.at(-1)!.b, first.a);
  assert.ok(
    net.junctions.some(([x, y]) => x === first.a[0] && y === first.a[1]),
  );
  assert.equal(
    net.nearest(move(first.a, first.yaw, 10), approach).way,
    first.road,
  );
});

for (const [direction, fromId, node, toId] of [
  ["entry", 16956896, 1043345736, 308799832],
  ["exit", 365968092, 236182, 4051450],
] as const) {
  test(`A 93 ${direction} allows a geometric handoff at node ${node}`, () => {
    const from = net.roads.find((r) => r.id === fromId)!;
    const to = net.segments.find((s) => s.road.id === toId)!;
    assert.equal(
      from.kind,
      direction === "entry" ? "motorway_link" : "motorway",
    );
    assert.equal(
      to.road.kind,
      direction === "entry" ? "motorway" : "motorway_link",
    );
    assert.equal(from.nodeIds!.at(-1), node);
    assert.equal(to.road.nodeIds![0], node);
    assert.deepEqual(from.points.at(-1), to.a);
    assert.equal(net.nearest(move(to.a, to.yaw, 10), from).way, to.road);
  });
}
