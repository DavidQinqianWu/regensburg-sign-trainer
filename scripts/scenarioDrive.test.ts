import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { approachMap } from "../src/approaches.ts";
import { buildControlGroups } from "../src/controlGroups.ts";
import { DrivingSession } from "../src/drivingSession.ts";
import { createExaminer } from "../src/examiner.ts";
import { buildLessons } from "../src/lessons.ts";
import { roadNetwork, type MapData } from "../src/roads.ts";
import { createScenario } from "../src/scenario.ts";
import { createSignalCycle } from "../src/signalCycle.ts";
import type { Traffic } from "../src/traffic.ts";
import { createTrafficSimulation } from "../src/trafficSimulation.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const { version } = JSON.parse(readFileSync("public/snapshot.json", "utf8"));
const model = approachMap(city, traffic);
const net = roadNetwork(city);
const controls = buildControlGroups(model, traffic);

// Use the real road matcher and throttle. The car can briefly lose the
// incoming edge just as its front reaches this intersection.
function driveStraight(seed: number) {
  const scenario = createScenario(model, traffic, {
    kind: "right-before-left",
    version,
    seed,
  });
  const { way, segment, reverse, at } = scenario;
  const j = model.junctions.at(way, segment, reverse);
  assert.ok(j && j.node === scenario.node);
  const start = net.segments.find((s) => s.road.id === way && s.i === segment);
  assert.ok(start);
  const session = new DrivingSession(
    net,
    buildLessons(net)[0]!,
    true,
    model.junctions,
  );
  session.spawn(start, at, reverse);
  const cycle = createSignalCycle(controls, seed);
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed,
    density: 1,
    scenario,
  });
  const examiner = createExaminer(session, controls, cycle, {
    scenario,
    scoreSpeed: false,
    approach: j.incoming,
  });
  const keys = new Set(["ArrowUp"]);
  for (let i = 0; i <= 300; i++) {
    const dt = i ? 1 / 60 : 0;
    session.advance(dt, { up: true, down: false, brake: false, steering: 0 });
    sim.step(dt, session);
    examiner.step(keys, sim, scenario.instruction);
  }
  assert.ok(sim.context.known);
  return examiner.findings.filter((f) =>
    /未让优先车辆先行|通过路权观察点/.test(f.message),
  );
}

test("accelerating into the mapped right-before-left conflict is graded once", () => {
  const findings = driveStraight(1);
  assert.deepEqual(
    findings.map((f) => f.kind),
    ["error"],
  );
  assert.match(findings[0]!.message, /未让优先车辆先行/);
  assert.ok(findings[0]!.t > 4 && findings[0]!.t < 5);
});

test("the same mapped straight approach is clear without a conflicting car", () => {
  const findings = driveStraight(2);
  assert.deepEqual(
    findings.map((f) => f.kind),
    ["info"],
  );
  assert.match(findings[0]!.message, /通过路权观察点/);
});

test("every guided signal uses the same exercise phase as the driver's lamp", () => {
  for (const lesson of buildLessons(net)) {
    const c = lesson.control;
    if (c.stop) continue;
    const cycle = createSignalCycle(controls, 3, c);
    const groups = controls.groups.filter(
      (g) =>
        g.node === c.node &&
        g.road.id === c.road.id &&
        g.lanes.includes(lesson.lane),
    );
    assert.ok(groups.length);
    for (const [t, color] of [
      [0, 0],
      [7, 3],
      [8, 2],
      [16.9, 2],
      [17, 1],
      [20, 0],
    ] as const) {
      assert.equal(cycle.forControl(c.node, c.road.id, c.yaw, t), color);
      assert.equal(
        cycle.forControl(c.node, c.road.id, c.yaw, t, lesson.lane),
        color,
      );
      for (const group of groups) assert.equal(cycle.phase(group, t), color);
    }
  }
});
