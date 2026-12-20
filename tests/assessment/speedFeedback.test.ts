import assert from "node:assert/strict";
import test from "node:test";
import {
  DrivingSession,
  drivingInput,
  topSpeed,
} from "#core/algorithms/driving/drivingSession.ts";
import {
  speedWarning,
  visibleErrors,
} from "#core/algorithms/assessment/examiner.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { cityDrive, start } from "../fixtures/cityDrive.ts";

const throttle = new Set(["ArrowUp"]);

test("the speed curve, travel and top speed agree on a long calibration straight at different frame rates", () => {
  const net = roadNetwork({
    roads: [
      {
        id: 1,
        name: "test",
        marked: true,
        lanes: 2,
        forward: 1,
        points: [
          [0, 2200],
          [0, -2200],
        ],
        rules: { maxspeed: "30" },
      },
    ],
    heights: [],
  });
  for (const hz of [30, 60, 120]) {
    const car = new DrivingSession(net, undefined, true);
    car.spawn(net.segments[0]!, 0);
    const up = drivingInput(throttle);
    for (const [kmh, seconds, metres] of [
      [30, 4.8, 20.4],
      [50, 8.45, 61.5],
      [100, 21.3, 337],
      [120, 28.67, 563],
      [180, 62, 1979],
    ] as const) {
      while (car.time < 65 && !car.finished && car.speed * 3.6 < kmh)
        car.advance(1 / hz, up);
      assert.equal(car.finished, false);
      assert.ok(Math.abs(car.time - seconds) < 0.06);
      assert.ok(Math.abs(car.pose(up).travel - metres) < 1);
      assert.ok(Math.abs(2200 - car.p[1] - car.pose(up).travel) < 1e-6);
    }
    for (let i = 0; i < hz; i++) car.advance(1 / hz, up);
    assert.equal(car.speed, topSpeed);
    const coast = drivingInput(new Set());
    car.advance(1 / hz, coast);
    assert.ok(car.speed < topSpeed);
    const brake = drivingInput(new Set(["Space"]));
    for (let i = 0; i < 7 * hz; i++) car.advance(1 / hz, brake);
    assert.equal(car.speed, 0);
    assert.ok(!car.finished);
  }
});

test("holding throttle past the city 30 plate gives one live warning that tracks speed and replays", () => {
  const { session, net, tick, examiner } = cityDrive();
  session.spawn(
    net.segments.find((s) => s.road.id === start.way && s.i === start.segment)!,
    start.at,
  );
  session.time = 8; // Through green
  for (let n = 0; n < 515; n++) {
    tick(throttle);
    if (session.p[1] > 27) assert.equal(examiner.overLimit, undefined);
  }
  assert.ok(session.speed * 3.6 > 50);
  assert.equal(examiner.overLimit, 30);
  assert.equal(examiner.findings.length, 1);
  const event = examiner.findings[0]!;
  assert.equal(event.speedLimit, 30);
  assert.equal(event.kind, "error");
  assert.ok(event.p[1] < 27);
  const first = examiner.frames.find((f) => f.t === event.t)!;
  assert.deepEqual(first.p, event.p);
  assert.equal(first.overLimit, 30);
  assert.equal(Math.round(first.speed * 3.6), 36);
  assert.equal(event.message, speedWarning(first.speed, 30));
  const forty = examiner.frames.find((f) => Math.round(f.speed * 3.6) === 40)!;
  assert.equal(
    speedWarning(forty.speed, forty.overLimit!),
    "超速 · 限速 30 km/h，当前 40 km/h",
  );
  assert.deepEqual(visibleErrors(examiner.findings, forty.t, true, true), []);
  const brake = new Set(["Space"]);
  for (let n = 0; n < 80; n++) tick(brake);
  assert.equal(examiner.overLimit, undefined);
  assert.equal(examiner.frames.at(-1)!.overLimit, undefined);
  assert.equal(examiner.findings.length, 1);
});

test("use the displayed km/h, rearm after slowing down, and do not grade walking pace numerically", () => {
  const { session, pose, examiner, net } = cityDrive();
  session.currentRoad = net.roads.find((r) => r.name === "学园路")!;
  const west = -Math.PI / 2;
  pose([-275, -61.75], west, 40 / 3.6);
  pose([-277, -61.75], west, 30 / 3.6);
  assert.deepEqual(
    examiner.findings.map((f) => f.message),
    [],
  );
  for (const [speed, metres] of [
    [31, 0],
    [35, 0.2],
    [36, 0.4],
    [40, 1],
    [35, 2],
    [40, 3],
  ] as const)
    pose([-278 - metres, -61.75], west, speed / 3.6);
  assert.deepEqual(
    examiner.findings.map((f) => f.message),
    ["超速 · 限速 30 km/h，当前 36 km/h", "超速 · 限速 30 km/h，当前 40 km/h"],
  );
  const stone = cityDrive();
  stone.session.currentRoad = net.roads.find((r) => r.name === "石板巷")!;
  stone.pose([-180, 0], west, 12);
  assert.equal(stone.examiner.overLimit, undefined);
  assert.deepEqual(stone.examiner.findings, []);
});

test("the 50 zone warns at a displayed 56, including replay and rearming at 55", () => {
  const { session, pose, examiner, net } = cityDrive();
  session.currentRoad = net.roads[0]!;
  for (const kmh of [50, 51, 55, 55.49, 55.51, 57, 55, 56]) {
    pose([3.3, 46], 0, kmh / 3.6);
    const expected = Math.round(kmh) > 55 ? 50 : undefined;
    assert.equal(examiner.overLimit, expected);
    assert.equal(examiner.frames.at(-1)?.overLimit, expected);
  }
  assert.deepEqual(
    examiner.findings.map((f) => f.speedLimit),
    [50, 50],
  );
});
