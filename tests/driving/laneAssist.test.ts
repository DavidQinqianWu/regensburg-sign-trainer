import assert from "node:assert/strict";
import test from "node:test";
import { delta, local, move } from "#core/algorithms/roads/geometry.ts";
import { cityDrive, net } from "../fixtures/cityDrive.ts";

function onSegment(way: number, index: number, at: number, reverse = false) {
  const drive = cityDrive();
  const segment = net.segments.find((s) => s.road.id === way && s.i === index)!;
  drive.session.spawn(segment, at, reverse);
  return drive;
}

test("straight driving gently settles in the occupied lane in either direction", () => {
  for (const [way, segment, reverse, shift] of [
    [1, 1, false, 0], // through lane
    [1, 1, false, -3.3], // left-only lane
    [1, 1, true, 0], // opposite direction
    [9, 10, false, 0], // diagonal one-way street
  ] as const) {
    const { session, pose, tick, examiner } = onSegment(way, segment, 40, reverse);
    const { p, yaw } = session;
    const origin = move(p, yaw, 0, shift);
    pose(move(origin, yaw, 0, 0.5), yaw + 0.04, 8);
    for (let i = 0; i < 180; i++) {
      tick();
      const { right } = local(session.p, origin, yaw);
      assert.ok(right > -0.05 && right < 0.65);
      assert.ok(Math.abs(delta(session.yaw, yaw)) < 0.06);
    }
    assert.ok(Math.abs(local(session.p, origin, yaw).right) < 0.1);
    assert.ok(Math.abs(delta(session.yaw, yaw)) < 0.015);
    assert.deepEqual(examiner.findings, []);
    assert.ok(!session.finished);
  }
});

test("a brief tap at 50 km/h settles without riding the edge line", () => {
  const { session, pose, tick, examiner } = onSegment(1, 1, 18);
  const { p, yaw } = session;
  pose(p, yaw, 50 / 3.6);
  const right = new Set(["ArrowRight"]);
  for (let i = 0; i < 6; i++) tick(right);
  assert.ok(session.yaw > 0.004);
  for (let i = 0; i < 180; i++) tick();
  assert.ok(Math.abs(local(session.p, p, yaw).right) < 0.1);
  assert.deepEqual(examiner.findings, []);
});

test("manual steering takes over immediately and has time to unwind", () => {
  const { session, pose, tick } = onSegment(1, 1, 40);
  pose([3.7, 68], 0, 8);
  for (let i = 0; i < 6; i++) tick();
  assert.ok(session.yaw < 0);
  const before = session.yaw;
  tick(new Set(["ArrowRight"]));
  assert.ok(session.yaw > before);
  for (let i = 0; i < 8; i++) {
    const yaw = session.yaw;
    tick();
    assert.ok(session.yaw >= yaw);
  }
  const released = session.yaw;
  for (let i = 0; i < 10; i++) tick();
  assert.ok(session.yaw < released);
});

test("the driver keeps control between lanes, at junctions, in bends and through the merge", () => {
  for (const [way, segment, at, offset] of [
    [1, 1, 40, -1.65], // on the divider
    [1, 1, 40, -6.6], // opposing lane
    [1, 2, 5, 0.4], // junction
    [2, 2, 8, -0.6], // taper
    [4, 5, 1, 0.4], // bend
    [5, 6, 0.5, 0.4], // roundabout
    [12, 0, 20, 0.4], // no markings
  ] as const) {
    const { session, pose, tick } = onSegment(way, segment, at);
    const { p, yaw } = session;
    pose(move(p, yaw, 0, offset), yaw, 6);
    for (let i = 0; i < 6; i++) tick();
    assert.equal(session.yaw, yaw);
    assert.ok(!session.finished);
  }
});

test("signalling, reversing and a deliberate turn suppress centring", () => {
  for (const [signal, speed, yaw] of [
    [-1, 8, 0],
    [0, -3, 0],
    [0, 8, 0.2],
  ] as const) {
    const { session, pose, tick } = onSegment(1, 1, 40);
    pose([3.7, 68], yaw, speed);
    if (signal) session.signal(signal);
    for (let i = 0; i < 12; i++) tick();
    assert.equal(session.yaw, yaw);
  }
});
