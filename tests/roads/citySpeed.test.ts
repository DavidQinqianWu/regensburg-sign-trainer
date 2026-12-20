import test from "node:test";
import assert from "node:assert/strict";
import { citySpeedLimits } from "#core/algorithms/roads/citySpeed.ts";
import { mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { city, model, traffic } from "../fixtures/cityDrive.ts";

const lookup = citySpeedLimits(city, traffic);
function edge(name: string, segment: number, reverse = false) {
  const road = city.roads.find((r) => r.name === name)!;
  return model.junctions.edge(road.id, segment, reverse)!;
}

test("the speed changes at each facing plate, including all zone entrances and exits", () => {
  const boundaries: Record<string, [number | null, number | null]> = {
    "274-30": [50, 30],
    "274-50": [30, 50],
    "274.1": [50, 30],
    "274.2": [30, 50],
    "325.1": [50, null],
    "325.2": [null, 50],
  };
  const count: Record<string, number> = {};
  for (const sign of traffic.signs) {
    if (!sign.code || !boundaries[sign.code]) continue;
    count[sign.code] = (count[sign.code] ?? 0) + 1;
    const [before, after] = boundaries[sign.code]!;
    const { segment, reverse } = sign.match!;
    const approach = model.junctions.edge(
      sign.candidateWay!,
      segment!,
      reverse!,
    )!;
    const yaw = (sign.heading! * Math.PI) / 180;
    const at = (metres: number) =>
      lookup(approach, move(mapPoint(sign), yaw, metres, -sign.offset!));
    assert.deepEqual(
      [at(-0.1), at(0), at(0.1)],
      [before, after, after],
      sign.id,
    );
  }
  assert.deepEqual(count, {
    "274-30": 4,
    "274-50": 3,
    "274.1": 3,
    "274.2": 3,
    "325.1": 2,
    "325.2": 2,
  });
});

test("northbound 30 continues through the signal up to the 50 plate only", () => {
  const at = (road: string, i: number, z: number) =>
    [false, true].map((reverse) => lookup(edge(road, i, reverse), [0, z]));
  assert.deepEqual(at("彩霞南路", 1, 46), [50, 50]);
  assert.deepEqual(at("彩霞南路", 2, 1), [30, 50]);
  assert.deepEqual(at("彩霞北路", 0, -1), [30, 50]);
  assert.deepEqual(at("彩霞北路", 1, -39), [30, 50]);
  assert.deepEqual(at("彩霞北路", 1, -40), [50, 50]);
  assert.equal(lookup(edge("虹桥路", 4), [4, 0]), 50);
});

test("a fresh start inside an area needs no driving history", () => {
  const both = (road: string, i: number, p: Point) =>
    [false, true].map((reverse) => lookup(edge(road, i, reverse), p));
  assert.deepEqual(both("学园路", 2, [-270, -60]), [50, 30]);
  assert.deepEqual(both("学园路", 29, [-270, 60]), [30, 50]);
  assert.deepEqual(both("学园路", 15, [-332, -20]), [30, 30]);
  assert.deepEqual(both("石板巷", 1, [-160, 0]), [null, null]);
  assert.deepEqual(both("花园街", 1, [-76, 60]), [30, 30]);
  assert.deepEqual(both("花园街", 2, [-74, 60]), [30, 30]);
  assert.deepEqual(both("南苑街", 0, [-75, 61]), [30, 30]);
  assert.deepEqual(both("南苑街", 1, [-75, 110]), [50, 50]);
  assert.equal(lookup(edge("月牙巷", 0), [60, -125]), 50);
  assert.equal(lookup(edge("月牙巷", 26), [-60, -150]), 30);
});

test("numeric plates support three digits and unresolved signs remain ungraded", () => {
  const approach = edge("彩霞南路", 1);
  const plate = traffic.signs.find(
    (s) => s.code === "274-30" && s.candidateWay === approach.road.id,
  )!;
  for (const [code, expected] of [
    ["274-100", 100],
    ["274-120", 120],
    ["274-?", null],
  ] as const) {
    const read = citySpeedLimits(city, {
      ...traffic,
      signs: [{ ...plate, code }],
    });
    assert.equal(read(approach, [0, 20]), expected);
    assert.equal(read(approach, [0, 30]), 50);
  }
  for (const invalid of [{ match: undefined }, { heading: null }, { lat: 0 }]) {
    const unknown = citySpeedLimits(city, {
      ...traffic,
      signs: [{ ...plate, ...invalid }],
    });
    assert.equal(unknown(approach, [0, 20]), null);
  }
  assert.equal(lookup(approach, [0, NaN]), null);
  assert.equal(lookup({ ...approach, i: -1 }, [0, 20]), null);
  assert.equal(
    lookup({ ...edge("月牙巷", 0), reverse: true }, [60, -144]),
    null,
  );
});
