import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import {
  DrivingSession,
  drivingInput,
} from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { buildLessons, exitSignal } from "#core/algorithms/driving/lessons.ts";
import { local } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { MapData } from "#core/data/roads.ts";
import { createScenario } from "#core/algorithms/driving/scenario.ts";
import {
  createSignalCycle,
  signalStatus,
} from "#core/algorithms/traffic/signalCycle.ts";
import { conflictingGreens } from "#core/algorithms/assessment/validation.ts";
import type { Traffic } from "#core/data/traffic.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";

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
  // Use the same rolling approach in both runs. From rest the cross traffic
  // would already be clear by the time the car covered these 40 metres.
  session.speed = 15 / 3.6;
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
    const cycle = createSignalCycle(controls, 3, {
      ...c,
      exit: exitSignal(net, lesson),
    });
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

test("Odessa-Ring through exercise cycles the Kalkwerkstraße exit while parked", () => {
  const [lesson] = buildLessons(net);
  assert.ok(lesson);
  const entry = lesson.control;
  const exit = exitSignal(net, lesson);
  assert.equal(exit?.node, 320034094);
  assert.ok(exit);
  const cycle = createSignalCycle(controls, 1, { ...entry, exit });
  assert.deepEqual(conflictingGreens(cycle), []);
  assert.deepEqual(signalStatus(cycle, exit, 16.75), {
    phase: 0,
    remaining: 7,
  });
  const session = new DrivingSession(net, lesson, false);
  const seen = new Set<number>();
  const plan = cycle.plans.find((p) =>
    p.slots.some((s) => s.groups.some((g) => g.node === entry.node)),
  )!;
  for (let second = 0; second < plan.period; second++) {
    const bound: NonNullable<ReturnType<typeof signalStatus>> = signalStatus(
      cycle,
      exit,
      session.time,
    )!;
    assert.ok((bound.remaining ?? Infinity) <= 39);
    assert.equal(
      bound.phase,
      cycle.forControl(exit.node, exit.road.id, exit.yaw, second, 0),
    );
    if (bound.phase === 2) seen.add(second);
    session.advance(1, { up: false, down: false, brake: true, steering: 0 });
    assert.equal(session.speed, 0);
  }
  assert.equal(Math.min(...seen), 24);
  for (let i = 24; i < plan.period; i += 48) assert.ok(seen.has(i));
  // Every non-priority approach and pedestrian crossing still has a turn.
  for (const slot of plan.slots) {
    const ticks = Array.from({ length: plan.period }, (_, t) => t);
    if (slot.mode === "motor") {
      for (const group of slot.groups)
        assert.ok(ticks.some((t) => cycle.phase(group, t) === 2));
    } else {
      const { mode, crossing } = slot;
      assert.ok(ticks.some((t) => cycle.crossing(crossing!, mode, t) === 2));
    }
  }
});

test("opposing or distant exit signals never become the next training light", () => {
  const lessons = buildLessons(net);
  for (const index of [2, 3, 5])
    assert.equal(exitSignal(net, lessons[index]!), undefined);
});

test("a driver can stop between both Odessa-Ring lights and finish on green", () => {
  const lesson = buildLessons(net)[0]!;
  const entry = lesson.control;
  const exit = exitSignal(net, lesson)!;
  const cycle = createSignalCycle(controls, 1, { ...entry, exit });
  const session = new DrivingSession(net, lesson, false, model.junctions);
  session.lessonPhase = (t) =>
    cycle.forControl(entry.node, entry.road.id, entry.yaw, t, lesson.lane);
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed: 1,
    density: 0,
  });
  const examiner = createExaminer(session, controls, cycle, {
    scoreSpeed: false,
  });
  const exitPhase = () => signalStatus(cycle, exit, session.time)?.phase;
  function driveUntil(done: () => boolean, ...pressed: string[]) {
    const keys = new Set(pressed);
    const input = drivingInput(keys);
    const deadline = session.time + 20;
    while (!done() && !session.finished && session.time < deadline) {
      session.advance(1 / 60, input);
      sim.step(1 / 60, session);
      examiner.step(keys, sim, lesson.name);
    }
    assert.ok(done(), "Did not reach the next driving landmark");
  }
  driveUntil(() => session.lessonPhase!(session.time) === 2);
  driveUntil(
    () => local(session.p, entry.point, entry.yaw).ahead > 5,
    "ArrowUp",
  );
  driveUntil(() => session.speed === 0, "Space");
  assert.ok(session.crossed && !session.finished);
  assert.equal(session.speed, 0);
  assert.ok(local(session.p, exit.point, exit.yaw).ahead < 0);
  assert.equal(exitPhase(), 0);
  const stopped = [...session.p];
  driveUntil(() => exitPhase() === 2);
  assert.deepEqual(session.p, stopped);
  assert.equal(exitPhase(), 2);
  // Follow the left bend, then unwind just before the exit centreline to
  // allow for steering lag. The landmarks are independent of acceleration.
  driveUntil(() => session.yaw <= lesson.yaw - 0.15, "ArrowUp", "ArrowLeft");
  driveUntil(
    () => local(session.p, lesson.gate, lesson.yaw).right <= 0.3,
    "ArrowUp",
  );
  driveUntil(() => session.yaw >= lesson.yaw - 0.08, "ArrowUp", "ArrowRight");
  driveUntil(() => session.finished, "ArrowUp");
  assert.ok(session.finished);
  assert.equal(exitPhase(), 2);
  assert.deepEqual(
    examiner.findings.filter((f) => f.kind === "error"),
    [],
  );
});
