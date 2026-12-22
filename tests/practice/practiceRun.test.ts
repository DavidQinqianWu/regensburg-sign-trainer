import test from "node:test";
import assert from "node:assert/strict";
import { places, streetStart } from "#core/practice/cityStreets.ts";
import { drivingInput } from "#core/algorithms/driving/drivingSession.ts";
import { visibleErrors } from "#core/algorithms/assessment/examiner.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";
import {
  practiceClock,
  readRun,
  runParams,
  type PracticeRun,
} from "#core/practice/practiceRun.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import {
  cityDrive,
  model,
  cycle,
  controls,
  net,
} from "../fixtures/cityDrive.ts";

const { version } = practiceMap();
const known = (id: string) => places.some((p) => p.id === id);
const initial = { street: "central", density: 2, seed: 0 };

test("a saved run pins city version, spawn, density and traffic without importing arbitrary URL options", () => {
  for (const run of [
    initial,
    { street: "garden", density: 0, seed: 0xffffffff },
  ]) {
    const query = runParams(run, version);
    assert.deepEqual(
      readRun(new URLSearchParams(query.toString()), version, known),
      run,
    );
    assert.equal(readRun(query, version + "2", known), undefined);
  }
  for (const [name, value] of [
    ["street", "unknown"],
    ["density", "-1"],
    ["density", "4"],
    ["density", ""],
    ["run", "bad"],
    ...["-1", "1.2", "4294967296", "NaN", ""].map(
      (v) =>
        [
          "run",
          runParams(initial, version).get("run")!.slice(0, -1) + v,
        ] as const,
    ),
  ] as const) {
    const params = runParams(initial, version);
    params.set(name, value);
    assert.equal(readRun(params, version, known), undefined);
  }
  assert.equal(
    readRun(new URLSearchParams("seed=7&way=2"), version, known),
    undefined,
  );
});

function trial(run: PracticeRun, hz: number, seconds: number, up = true) {
  const { session: car, examiner: exam } = cityDrive();
  const spawn = streetStart(net, run.street)!;
  car.spawn(
    net.segments.find((s) => s.road.id === spawn.way && s.i === spawn.segment)!,
    spawn.at,
    spawn.reverse,
  );
  const sim = createTrafficSimulation(model, controls, cycle, run);
  const advance = practiceClock();
  const keys = new Set<string>();
  const tick = (dt: number) => {
    car.advance(dt, drivingInput(keys));
    sim.step(dt, car);
    exam.step(keys, sim, "");
    return !exam.collision && !car.finished;
  };
  tick(0);
  if (up) keys.add("ArrowUp");
  for (let i = 0; i < seconds * hz && !exam.collision && !car.finished; i++)
    advance(1 / hz, tick);
  return { car, sim, exam };
}

test("same seed and controls produce the same traffic and contact frame at 30, 60 and 120 Hz", () => {
  const run = readRun(runParams(initial, version), version, known)!;
  const baseline = trial(initial, 60, 8).exam;
  assert.ok(baseline.collision);
  for (const hz of [30, 60, 120]) {
    const { exam } = trial(run, hz, 8);
    assert.deepEqual(exam.frames, baseline.frames);
    assert.deepEqual(exam.findings, baseline.findings);
  }
  assert.notDeepEqual(
    trial({ ...run, seed: 7 }, 60, 8).exam.frames[0]!.actors,
    baseline.frames[0]!.actors,
  );
  const empty = trial({ ...run, density: 0 }, 60, 8);
  assert.ok(empty.exam.frames.every((f) => !f.actors.length));
  assert.equal(empty.exam.collision, undefined);
});

test("first contact is visible with feedback off, identifies the vehicle and stops before another impact", () => {
  for (const [seed, vehicle] of [
    [0, "小汽车"],
    [7, "公交车"],
    [30, "校车"],
  ] as const) {
    const run = { ...initial, seed };
    const { car, sim, exam } = trial(run, 60, 8);
    const hit = exam.collision!;
    assert.equal(hit.kind, "skip");
    assert.ok(hit.message.includes(vehicle));
    assert.match(hit.basis, /责任未判定/);
    const frame = exam.frames.at(-1)!;
    assert.equal(hit.t, frame.t);
    assert.equal(hit.t, car.time);
    assert.deepEqual(hit.p, frame.p);
    assert.equal(hit.collision?.speedKmh, Math.round(frame.speed * 3.6));
    assert.ok(frame.actors.some((a) => a.id === hit.collision?.actor));
    assert.equal(sim.events.length, 1);
    // Opening the report forces one final sample on the same tick.
    exam.step(new Set(), sim, "", true, true);
    assert.deepEqual(
      exam.findings.filter((f) => f.collision),
      [hit],
    );
    for (const replay of [true, false]) {
      assert.deepEqual(
        visibleErrors(exam.findings, hit.t, false, replay).filter(
          (f) => f.collision,
        ),
        [hit],
      );
      assert.deepEqual(
        visibleErrors(exam.findings, hit.t - 0.1, false, replay).filter(
          (f) => f.collision,
        ),
        [],
      );
    }
    const waiting = trial(run, 60, 10, false);
    assert.equal(waiting.exam.collision, undefined);
    assert.deepEqual(waiting.exam.findings, []);
  }
});

test("a delayed decision is shown when confirmed but replay follows the evidence", () => {
  const conflict = {
    t: 10,
    confirmedAt: 14,
    p: [0, 0] as [number, number],
    way: 11,
    road: "花园街",
    message: "未让右侧来车先行",
    basis: "直行",
    kind: "error" as const,
  };
  assert.deepEqual(visibleErrors([conflict], 10, true, false), []);
  assert.deepEqual(visibleErrors([conflict], 14, true, false), [conflict]);
  assert.deepEqual(visibleErrors([conflict], 10, false, true), [conflict]);
  assert.deepEqual(visibleErrors([conflict], 14, false, true), []);
});

test("the simulation stops on the requested substep, even on a slow rendering frame", () => {
  const advance = practiceClock();
  let n = 0;
  advance(0.1, () => ++n < 2);
  assert.equal(n, 2);
});
