import test from "node:test";
import assert from "node:assert/strict";
import { TurnJudge, lightPhase } from "#core/algorithms/assessment/judge.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { readFileSync } from "node:fs";

test("turns require the matching indicator before steering", () => {
  for (const side of [-1, 1]) {
    for (const indicator of [0, -side, side]) {
      const judge = new TurnJudge();
      judge.update(side * 0.2, 0, indicator);
      const error = judge.update(side * 0.65, 0, indicator);
      assert.equal(Boolean(error), indicator !== side);
      assert.equal(judge.turn, side);
    }
    const late = new TurnJudge();
    late.update(side * 0.17, 0, 0);
    assert.match(late.update(side * 0.65, 0, side)!, /开启过晚/);
  }
});
test("small steering corrections and compass wrap are ignored", () => {
  const judge = new TurnJudge();
  judge.update(-3.1, 3.1, 0);
  judge.update(3.35, 3.1, 0);
  judge.update(3.1, 3.1, 0);
  assert.equal(judge.turn, 0);
  assert.equal(judge.update(3.7, 3.1, 1), undefined);
});
test("crossing directions cannot have green simultaneously", () => {
  for (let i = 0; i < 48; i += 0.25)
    if (lightPhase(i) === 2) assert.equal(lightPhase(i, true), 0);
});
test("real approach metadata and local terrain", () => {
  const net = roadNetwork(
    JSON.parse(readFileSync("public/roads.json", "utf8")),
  );
  const odessa = net.controls.find((c) => c.road.id === 253066923)!;
  assert.deepEqual(odessa.turn, ["left", "left;through", "right"]);
  assert.deepEqual(odessa.point, [648.16, 71.82]);
  assert.ok(net.height(odessa.point) > -10 && net.height(odessa.point) < 60);
  assert.equal(net.controls.filter((c) => c.stop).length, 2);
});

test("bridges and crossings only connect at shared OSM nodes", () => {
  const points: [number, number][] = [
    [-10, 0],
    [0, 0],
    [10, 0],
  ];
  const main = {
    id: 1,
    name: "A",
    lanes: 2,
    forward: 1,
    marked: true,
    points,
    nodeIds: [1, 2, 3],
  };
  const cross = {
    ...main,
    id: 2,
    name: "B",
    nodeIds: [4, 5, 6],
    points: points.map(([x]): [number, number] => [0, x]),
  };
  const data = {
    roads: [main, cross],
    heights: [
      [330, 330],
      [330, 330],
    ],
  };
  const bridge = roadNetwork(data);
  assert.equal(bridge.junctions.length, 0);
  assert.ok(bridge.nearest([0, 8], main).gap > 0);
  cross.nodeIds[1] = 2;
  const junction = roadNetwork(data);
  assert.deepEqual(junction.junctions, [[0, 0]]);
  assert.equal(junction.nearest([0, 8], main).street, "B");
});
test("city data uses OSM topology, keeps signs outside the quiz sample and covers known intersections", () => {
  const city = roadNetwork(
    JSON.parse(readFileSync("public/city.json", "utf8")),
  );
  const traffic: import("#core/data/traffic.ts").Traffic = JSON.parse(
    readFileSync("public/traffic.json", "utf8"),
  );
  assert.ok(city.roads.length > 10000);
  const ring = city.roads.find((r) => r.id === 28923694)!;
  assert.equal(ring.roundabout, true);
  assert.equal(ring.nodeIds![0], ring.nodeIds!.at(-1));
  assert.equal(ring.name, "Hunsrückstraße");
  const stop = city.controls.find((c) => c.node === 8171471547)!;
  assert.equal(stop.stop, true);
  assert.equal(stop.road.name, "Gärtnerstraße");
  const odessa = city.controls.find((c) => c.node === 8220568956)!;
  assert.deepEqual(odessa.turn, ["left", "left;through", "right"]);
  assert.deepEqual(odessa.point, [648.16, 71.82]);
  assert.ok(traffic.signs.length > 8000);
  assert.equal(
    new Set(traffic.signs.map((s) => s.id)).size,
    traffic.signs.length,
  );
  assert.ok(
    traffic.signs.every(
      (s) => Number.isFinite(s.lat) && Number.isFinite(s.lng),
    ),
  );
  assert.ok(traffic.observations.some((o) => o.category === "mini_roundabout"));
  for (const code of ["253", "274-30", "274-70", "205", "206", "237", "277"])
    assert.ok(traffic.signs.some((s) => s.code === code));
});
