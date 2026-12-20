import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import {
  validateCity,
  isExamEligible,
  validateScenario,
  replayPilots,
  conflictingGreens,
} from "#core/algorithms/assessment/validation.ts";
import type { Traffic, Marker } from "#core/data/traffic.ts";
import type { MapData } from "#core/data/roads.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const model = approachMap(city, traffic);
const controls = buildControlGroups(model, traffic);

test("each pilot can replay a directed path to its fixed exit", () => {
  const results = replayPilots(model);
  assert.equal(results.length, 5);
  for (const p of results) {
    assert.ok(p.passed, p.title);
    const route = p.replay.map((s) =>
      model.junctions.edge(s.way, s.segment, s.reverse)!,
    );
    assert.equal(route.at(-1)?.road.id, p.target);
    for (let i = 1; i < route.length; i++)
      assert.ok(model.graph.successors(route[i - 1]!).includes(route[i]!));
  }
  const changed = approachMap(
    { ...city, roads: city.roads.filter((r) => r.id !== 894539605) },
    traffic,
  );
  assert.equal(replayPilots(changed)[0]!.passed, false);
});

test("injected conflicts isolate their own ways and leave other pilots available", () => {
  const s: Marker = {
    id: "wrong",
    lat: 49,
    lng: 12,
    code: "206",
    value: "DE:206",
    observed: null,
    heading: 0,
    direction: "manual",
    candidateWay: 5098134,
    offset: 0,
    match: {
      segment: 1,
      reverse: false,
      lanes: null,
      controls: [],
      alternatives: [],
    },
  };
  const orphan: Marker = {
    ...s,
    id: "orphan",
    value: "complementary--example",
    code: null,
    match: { ...s.match!, supplementOf: "missing" },
  };
  const broken = { ...traffic, signs: [...traffic.signs, s, orphan] };
  const report = validateCity(city, broken, "sample", model, controls);
  assert.equal(report.version, "sample");
  const errors = report.pilots[0]!.unresolved;
  assert.ok(
    errors.some((i) => i.code === "wrong-approach" && i.evidence === "wrong"),
  );
  assert.ok(
    errors.some(
      (i) => i.code === "orphan-supplement" && i.evidence === "orphan",
    ),
  );
  assert.equal(isExamEligible(report, report.pilots[0]!.wayIds), false);
  assert.ok(report.pilots.some((p) => isExamEligible(report, p.wayIds)));
  assert.equal(isExamEligible(report, []), false);
  assert.equal(isExamEligible(report, [-999]), false);
});

test("conflicting priorities and missing temporary end conditions block a scenario", () => {
  assert.deepEqual(
    validateScenario({ way: 1, signs: ["205", "306"], temporaryLimit: 30 }),
    ["priority-conflict", "missing-release"],
  );
  assert.deepEqual(
    validateScenario({
      way: 1,
      signs: ["205", "215"],
      temporaryLimit: 30,
      endsAt: 60,
    }),
    [],
  );
  assert.deepEqual(validateScenario({ way: 1, signs: ["274-30"] }), []);
});

test("injected simultaneous green on distinct approaches is detected", () => {
  const cycle = createSignalCycle(controls, 17);
  assert.deepEqual(conflictingGreens(cycle), []);
  const target = cycle.plans.find(
    (p) => p.slots.filter((s) => s.mode === "motor").length > 1,
  )!;
  const unsafe = { ...cycle, plans: [target], phase: () => 2 as const };
  assert.deepEqual(conflictingGreens(unsafe), [target]);
  const report = validateCity(city, traffic, "unsafe", model, controls, unsafe);
  assert.ok(report.counts["conflicting-green"]);
  for (const slot of target.slots)
    for (const g of slot.groups)
      assert.equal(isExamEligible(report, [g.road.id]), false);
});
