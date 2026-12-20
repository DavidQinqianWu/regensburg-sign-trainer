import assert from "node:assert/strict";
import test from "node:test";
import { CAR_LENGTH } from "#core/config.ts";
import { lanesFor } from "#core/algorithms/roads/lanes.ts";
import { local, move } from "#core/algorithms/roads/geometry.ts";
import type { Control } from "#core/algorithms/roads/network.ts";
import { signalStatus } from "#core/algorithms/traffic/signalCycle.ts";
import { cityDrive, controls, cycle, net } from "../fixtures/cityDrive.ts";

// Start with the bumper four metres short of the line. Cross it under
// throttle, optionally braking to a full stop inside the last three metres.
function crossLine(line: Control, lane: number, time: number, stop = false) {
  const { session: car, tick, examiner } = cityDrive();
  const { reverse, index } = line.road.controls!.find(
    (c) => c.node === line.node,
  )!;
  const segment = net.segments.find(
    (s) => s.road === line.road && s.i === index - Number(!reverse),
  )!;
  const gap = 4 + CAR_LENGTH / 2;
  car.spawn(segment, reverse ? gap : segment.length - gap, reverse);
  const lanes = lanesFor(line.road, reverse);
  car.p = move(car.p, car.yaw, 0, lanes[lane]!.offset - lanes.at(-1)!.offset);
  car.time = time;
  const bumper = () =>
    local(car.p, line.point, line.yaw).ahead + CAR_LENGTH / 2;
  let crossedAt: number | undefined;
  function hold(key: string, count: number) {
    const keys = new Set([key]);
    for (let i = 0; i < count; i++) {
      tick(keys);
      if (bumper() > 0) crossedAt ??= car.time;
    }
  }
  hold("ArrowUp", 60);
  assert.equal(car.currentEdge?.to, line.node);
  if (stop) {
    hold("Space", 30);
    assert.equal(car.speed, 0);
    assert.ok(bumper() < 0 && bumper() > -3);
  }
  hold("ArrowUp", stop ? 120 : 90);
  assert.ok(crossedAt !== undefined && !car.finished);
  for (const finding of examiner.findings) {
    const frame = examiner.frames.find((f) => f.t === finding.t);
    assert.deepEqual(frame?.p, finding.p);
    assert.equal(frame?.lane, lane);
  }
  return { crossedAt, findings: examiner.findings };
}

test("all five signal groups grade the displayed phase at bumper crossing once", () => {
  assert.equal(controls.groups.length, 5);
  for (const group of controls.groups) {
    const line = net.controls.find((c) => c.node === group.node)!;
    const lane = group.lanes[0]!;
    // At full throttle the bumper reaches the line just over 2 s after launch.
    const period = cycle.plans[0]!.period;
    for (const phase of [0, 3, 2]) {
      const start = Array.from({ length: period }, (_, i) => i).find(
        (t) => cycle.phase(group, t) === phase,
      );
      assert.ok(start !== undefined, group.id);
      const { crossedAt, findings } = crossLine(line, lane, period + start - 2);
      assert.equal(signalStatus(cycle, line, crossedAt, lane)?.phase, phase);
      assert.deepEqual(
        findings.map((f) => [f.kind, f.message, f.t]),
        phase === 2 ? [] : [["error", "红灯越线", crossedAt]],
        group.id,
      );
    }
  }
});

test("each STOP line needs its own complete halt after a restart", () => {
  const stops = net.controls.filter((c) => c.stop);
  assert.equal(stops.length, 2);
  for (const line of stops) {
    assert.deepEqual(crossLine(line, 0, 0, true).findings, []);
    const { crossedAt, findings } = crossLine(line, 0, 0);
    assert.deepEqual(
      findings.map((f) => [f.kind, f.message, f.t]),
      [["error", "STOP 线前没有完全停稳", crossedAt]],
      line.road.name,
    );
  }
});
