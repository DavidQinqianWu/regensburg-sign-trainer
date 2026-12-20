import test from "node:test";
import assert from "node:assert/strict";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { defaultLaneWidth as width } from "#core/algorithms/roads/lanes.ts";
import type { Road } from "#core/data/roads.ts";
import {
  createRoadCutaway,
  roadLayer,
} from "#core/algorithms/roads/roadVisibility.ts";

const ground: Road = {
  id: 1,
  name: "Ground",
  lanes: 2,
  forward: 1,
  marked: true,
  points: [
    [0, 20],
    [0, -20],
  ],
};
const bridge: Road = {
  ...ground,
  id: 2,
  name: "Bridge",
  bridge: true,
  points: [
    [-20, 0],
    [20, 0],
  ],
};
const tunnel: Road = {
  ...ground,
  id: 3,
  name: "Tunnel",
  tunnel: true,
  points: [
    [-20, 10],
    [20, 10],
  ],
};
const net = roadNetwork({ roads: [ground, bridge, tunnel], heights: [] });

test("explicit layers override bridge and tunnel defaults", () => {
  assert.equal(roadLayer(ground), 0);
  assert.equal(roadLayer(bridge), 1);
  assert.equal(roadLayer(tunnel), -1);
  assert.equal(roadLayer({ ...bridge, layer: 0 }), 0);
  assert.equal(roadLayer({ ...tunnel, layer: -2 }), -2);
});

test("the active road stays visible and cuts only the overlapping span", () => {
  const below = createRoadCutaway(net, [0, 0], 0);
  assert.equal(below([0, 0], ground), false);
  assert.equal(below([0, 0], bridge), true);
  assert.equal(below([width, 0], bridge), false);
  const above = createRoadCutaway(net, [0, 0], 1);
  assert.equal(above([0, 0], bridge), false);
  assert.equal(above([0, 0], ground), true);
  assert.equal(above([0, 10], ground), false);
});

test("tunnels stay hidden from the surface even outside a crossing", () => {
  const surface = createRoadCutaway(net, [0, 0], 0);
  assert.equal(surface([15, 10], tunnel), true);
  const underground = createRoadCutaway(net, [0, 10], -1);
  assert.equal(underground([15, 10], tunnel), false);
  assert.equal(underground([0, 10], ground), true);
  assert.equal(underground([0, 0], ground), false);
});
