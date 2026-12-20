import test from "node:test";
import assert from "node:assert/strict";
import {
  priorityRule,
  roadLimit,
  signedLimit,
} from "#core/algorithms/roads/roadRules.ts";
import type { Road } from "#core/data/roads.ts";

test("priority is scoped to the current approach and working signal", () => {
  const approach = {
    verified: true,
    entrance: "ordinary",
    signs: ["206"],
  } as const;
  for (const [signs, expected] of [
    [[], "right-before-left"],
    [["206"], "stop"],
    [["205"], "yield"],
    [["205", "215"], "ring-yield"],
    [["215"], "unknown"],
    [["301"], "priority"],
    [["306"], "priority"],
    [["306", "206"], "unknown"],
  ] as const)
    assert.equal(
      priorityRule({ ...approach, signs: [...signs] }).rule,
      expected,
    );
  for (const signal of [
    "green",
    "yellow",
    "red",
    "red-yellow",
    "off",
  ] as const) {
    const r = priorityRule({ ...approach, signs: ["206"], signal });
    assert.equal(
      r.rule,
      signal === "red-yellow" ? "red" : signal === "off" ? "stop" : signal,
    );
  }
  assert.equal(
    priorityRule({ verified: false, signs: ["206"] }).gradable,
    false,
  );
  assert.equal(
    priorityRule({ verified: true, entrance: "ordinary" }).gradable,
    false,
  );
  for (const entrance of [
    "driveway",
    "lowered-kerb",
    "traffic-calmed",
    "field",
    "motorway-entry",
  ] as const)
    assert.notEqual(
      priorityRule({ verified: true, entrance, signs: [] }).rule,
      "right-before-left",
    );
});

const road: Road = {
  id: 1,
  lanes: 2,
  forward: 1,
  name: "Road",
  marked: true,
  points: [
    [0, 0],
    [0, 20],
  ],
};
test("conditional limits and direction refer to the original OSM order", () => {
  const tagged = {
    ...road,
    rules: {
      oneway: "-1",
      maxspeed: "50",
      "maxspeed:backward": "40",
      "maxspeed:backward:conditional": "30 @ (wet)",
    },
  };
  assert.equal(roadLimit(tagged, true).limit, 50);
  assert.equal(roadLimit(tagged).gradable, false);
  assert.equal(roadLimit(tagged, false, { wet: false }).limit, 40);
  assert.equal(roadLimit(tagged, false, { wet: true }).limit, 30);
  assert.equal(
    roadLimit({ ...road, rules: { "maxspeed:advisory": "130" } }).limit,
    null,
  );
  assert.equal(
    roadLimit({ ...road, rules: { "zone:maxspeed": "DE:30" } }).limit,
    30,
  );
});
test("local overnight and weekday conditions withhold judgment when the clock is missing", () => {
  const rules = { maxspeed: "50", "maxspeed:conditional": "30 @ 22:00-06:00" };
  const speed = (hour: number, weekday?: number) =>
    roadLimit({ ...road, rules }, false, {
      minute: hour * 60,
      weekday,
      verified: true,
    }).limit;
  assert.equal(speed(22), 30);
  assert.equal(speed(5), 30);
  assert.equal(speed(6), 50);
  rules["maxspeed:conditional"] = "30 @ (Mo-Fr 07:00-17:00)";
  assert.equal(speed(10, 5), 30);
  assert.equal(speed(10, 6), 50);
  assert.equal(speed(10), null);
  rules["maxspeed:conditional"] = "20 @ (snow)";
  assert.equal(speed(10), null);
});
test("wet limits, finite sections and explicit releases preserve zone state", () => {
  const signs = [
    { at: 0, code: "274.1", verified: true },
    { at: 25, code: "274-20", verified: true, until: 45 },
    { at: 65, code: "274-10", verified: true, wetOnly: true },
    { at: 80, code: "278", verified: true },
    { at: 110, code: "274.2", verified: true },
  ];
  assert.equal(signedLimit(signs, 25).limit, 20);
  assert.equal(signedLimit(signs, 45).limit, 30);
  assert.equal(signedLimit(signs, 70).gradable, false);
  assert.equal(signedLimit(signs, 70, { wet: false }).limit, 30);
  assert.equal(signedLimit(signs, 70, { wet: true }).limit, 10);
  assert.equal(signedLimit(signs, 90, { wet: true }).limit, 30);
  assert.equal(signedLimit(signs, 110, { wet: true }).limit, null);
  assert.equal(
    signedLimit([{ at: 0, code: "274-50", verified: false }], 15).gradable,
    false,
  );
});
