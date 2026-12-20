import test from "node:test";
import assert from "node:assert/strict";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import {
  DrivingSession,
  drivingInput,
} from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";

const { city, traffic } = practiceMap();
const model = approachMap(city, traffic);
const net = roadNetwork(city);

function drive(left: boolean, separate = true) {
  const controls = buildControlGroups(model, traffic);
  const approach = controls.groups.find(
    (g) => g.separatePhase && g.lanes.includes(left ? 0 : 1),
  )!;
  if (!separate) for (const g of controls.groups) g.separatePhase = false;
  const cycle = createSignalCycle(controls, 1);
  const session = new DrivingSession(net, undefined, true, model.junctions);
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed: 1,
    density: 0,
  });
  const examiner = createExaminer(session, controls, cycle, {
    scoreSpeed: false,
  });
  while (cycle.phase(approach, session.time) !== 2 && session.time < 100)
    session.time++;
  assert.equal(cycle.phase(approach, session.time), 2);
  function pose(x: number, z: number, yaw = 0, speed = 5) {
    session.time += 0.1;
    session.p = [x, z];
    session.yaw = yaw;
    session.speed = speed;
    session.advance(0, drivingInput(new Set()));
    examiner.step(new Set(), sim, "");
  }
  pose(left ? 0 : 3.3, 13);
  pose(left ? 0 : 3.3, 12);
  return {
    pose,
    errors: () =>
      examiner.findings
        .filter((f) => f.kind === "error" && f.basis.includes("模拟标线"))
        .map((f) => f.message),
  };
}

test("the south approach checks all three exits against the lane occupied at the stop line", () => {
  for (const left of [true, false]) {
    for (const [x, z, yaw, error] of [
      [-8, -1.75, -Math.PI / 2, left ? "" : "直行或右转车道不能左转"],
      [0, -8, 0, left ? "左转专用道不能直行" : ""],
      [8, 1.75, Math.PI / 2, left ? "左转专用道不能右转" : ""],
    ] as const) {
      const { pose, errors } = drive(left);
      // The first metre of the straight exit overlaps the turning area.
      pose(left ? 0 : 3.3, -1);
      assert.deepEqual(errors(), []);
      pose(x, z, yaw);
      pose(x, z, yaw);
      assert.deepEqual(errors(), error ? [error] : []);
    }
  }
});

test("reversing behind the line allows a fresh decision even after a short rollback", () => {
  const { pose, errors } = drive(true);
  pose(0, 12.8, 0, -1);
  pose(3.3, 12.8);
  pose(3.3, 12);
  pose(-7, -1.75, -Math.PI / 2);
  assert.deepEqual(errors(), ["直行或右转车道不能左转"]);
});

test("a shared signal is not a practice lane restriction", () => {
  const { pose, errors } = drive(true, false);
  pose(0, -8);
  assert.deepEqual(errors(), []);
});
