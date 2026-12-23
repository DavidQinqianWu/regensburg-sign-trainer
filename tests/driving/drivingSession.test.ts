import assert from "node:assert/strict";
import test from "node:test";
import { DrivingSession, sharpestCurvature } from "#core/algorithms/driving/drivingSession.ts";
import { buildLessons } from "#core/algorithms/driving/lessons.ts";
import { local, move } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { defaultLaneWidth as width } from "#core/algorithms/roads/lanes.ts";
import type { Road } from "#core/data/roads.ts";
import { buildRouting } from "#core/algorithms/roads/routing.ts";
import { buildJunctions } from "#core/algorithms/roads/junctions.ts";
import roads from "../fixtures/driving-roads.json" with { type: "json" };

const net = roadNetwork({ roads: roads as Road[], heights: [] });
const lessons = buildLessons(net);
const openGround = { ...net, paved: () => true };
const idle = { up: false, down: false, brake: false, steering: 0 };
const forward = { ...idle, up: true };

function drive(s: DrivingSession, frames: number, input = idle) {
  for (let i = 0; i < frames; i++) s.advance(1 / 60, input);
}

function driveUntil(s: DrivingSession, reached: () => boolean, input = idle) {
  const deadline = s.time + 12;
  while (!reached() && !s.finished && s.time < deadline)
    s.advance(1 / 60, input);
  assert.ok(reached(), "Did not reach " + reached);
}

function mappedSession(network = net) {
  const graph = buildRouting(network.roads, {
    ways: {},
    restrictions: [],
    unsupported: [],
  });
  return new DrivingSession(network, lessons[7]!, true, buildJunctions(graph));
}

test("reverse map starts keep the clicked distance and move to the opposite lane", () => {
  const s = mappedSession();
  const segment = net.segments.find((r) => r.road.id === 5098134 && r.i === 1)!;
  s.spawn(segment, 8, true);
  const { ahead, right } = local(s.p, segment.a, segment.yaw);
  assert.ok(Math.abs(ahead - 8) < 1e-8);
  assert.ok(Math.abs(right + width / 2) < 1e-8);
  drive(s, 30, forward);
  assert.ok(local(s.p, segment.a, segment.yaw).ahead < ahead);
});

test("a mapped Hunsrückstraße lap needs no left signal, the exit needs the right one", () => {
  const ring = net.segments.filter((seg) => seg.road.id === 28923694);
  const approach = net.segments.find((seg) => seg.road.id === 1084459486)!;
  for (const indicator of [0, -1, 1]) {
    const s = mappedSession();
    s.spawn(approach, 2);
    drive(s, 1, forward);
    // Replay centreline samples independently of the vehicle steering model.
    for (const segment of ring) {
      s.p = move(segment.a, segment.yaw, Math.min(5, segment.length / 2));
      s.yaw = segment.yaw;
      drive(s, 1, forward);
      assert.deepEqual(s.errors, []);
      assert.equal(s.finished, false);
    }
    if (indicator) s.signal(indicator);
    drive(s, 1, forward);
    s.p = move(approach.a, approach.yaw, 2);
    s.yaw = approach.yaw + Math.PI;
    drive(s, 1, forward);
    assert.deepEqual(
      s.errors,
      indicator === 1
        ? []
        : [indicator === 0 ? "驶出环岛前未打转向灯" : "驶出环岛前打错了方向灯"],
    );
  }
});

test("a mapped bend becomes a turn only when a third arm forms a T", () => {
  const arms: Road[] = [
    [0, 15],
    [15, 0],
    [0, -15],
  ].map(([x, y], i) => ({
    id: i + 1,
    name: String(i),
    lanes: 2,
    forward: 1,
    marked: true,
    points: [
      [0, 0],
      [x!, y!],
    ],
    nodeIds: [0, i + 1],
  }));
  for (const count of [2, 3]) {
    const network = roadNetwork({ roads: arms.slice(0, count), heights: [] });
    const s = mappedSession(network);
    s.spawn(network.segments[0]!, 6, true);
    drive(s, 1, forward);
    s.p = [6, 0];
    s.yaw = Math.PI / 2;
    drive(s, 1, forward);
    assert.deepEqual(s.errors, count === 2 ? [] : ["右转前未打转向灯"]);
  }
});

test("all eight exercises start on their recorded approaches with the original instructions", () => {
  const starts = lessons.map((lesson) => {
    const s = new DrivingSession(net, lesson, false);
    assert.ok(net.nearest(s.p).gap <= 0);
    assert.ok(lesson.half > 0);
    return [
      s.currentRoad.id,
      lesson.exit,
      lesson.target,
      Math.ceil(s.remaining),
    ];
  });
  assert.deepEqual(starts, [
    [253066923, 83250007, 0, 41],
    [402789644, 705296338, 1, 35],
    [211531924, -995622674, 1, 32],
    [1194469971, 148688857, 1, 31],
    [995622674, 211531925, -1, 31],
    [401007157, -995622676, 1, 34],
    [5098134, 894539605, -1, 25],
    [253066923, 240615971, 1, 42],
  ]);
});

test("a short steering tap stays small at any speed and builds up while pressed", () => {
  const degree = Math.PI / 180;
  for (const steering of [-1, 1]) {
    const s = new DrivingSession(net, lessons[0]!, true);
    s.speed = 30 / 3.6;
    const start = s.yaw;
    drive(s, 3, { ...idle, steering }); // 50 ms
    const pressed = steering * (s.yaw - start);
    drive(s, 12);
    const total = steering * (s.yaw - start);
    assert.ok(pressed > 0.1 * degree);
    assert.ok(total >= pressed && total < 1.2 * degree);
    assert.ok(!s.finished);
  }
});

// Movement alone, away from kerbs: the session would end on leaving the road.
function steer(kmh: number, seconds: number, until: number) {
  const s = new DrivingSession(openGround, undefined, true);
  s.speed = kmh / 3.6;
  const { p, yaw, speed } = s;
  for (let i = 0; i < Math.round(until * 60); i++) {
    s.speed = speed;
    s.advance(1 / 60, { ...idle, steering: i < Math.round(seconds * 60) ? -1 : 0 });
  }
  return { across: -local(s.p, p, yaw).right, turned: ((yaw - s.yaw) * 180) / Math.PI };
}

test("a tap only nudges the car and holding the key builds up a curve", () => {
  // Speed, then the limits for a 0.15 s tap one second later and for a
  // key held for one second: metres across and degrees turned.
  for (const [kmh, tapAcross, tapTurned, holdAcross, holdTurned] of [
    [10, 0.3, 4, [0.4, 0.9], [18, 30]],
    [30, 0.5, 3.5, [1, 1.9], [17, 30]],
    [50, 0.5, 2.2, [1, 1.9], [10, 18]],
    [100, 0.5, 1.2, [1, 1.9], [5, 9]],
  ] as const) {
    const tap = steer(kmh, 0.15, 1);
    const hold = steer(kmh, 1, 1);
    const name = `${kmh} km/h ` + JSON.stringify({ tap, hold });
    assert.ok(tap.across > 0.05 && tap.across < tapAcross, name);
    assert.ok(tap.turned > 0.2 && tap.turned < tapTurned, name);
    assert.ok(hold.across > holdAcross[0] && hold.across < holdAcross[1], name);
    assert.ok(hold.turned > holdTurned[0] && hold.turned < holdTurned[1], name);
  }
});

test("releasing the key straightens the wheel within half a second", () => {
  for (const kmh of [10, 30, 50, 100]) {
    const after = steer(kmh, 0.5, 1).turned;
    assert.ok(Math.abs(steer(kmh, 0.5, 1.5).turned - after) < 0.1);
  }
});

test("the curve a car can hold widens with speed", () => {
  assert.equal(sharpestCurvature(0), sharpestCurvature(15 / 3.6));
  for (const kmh of [30, 50, 100]) {
    const speed = kmh / 3.6;
    const sideways = speed ** 2 * sharpestCurvature(speed);
    assert.ok(sideways > 3 && sideways < 5);
  }
});

test("counter-steering changes direction within a tenth of a second and releasing adds little rotation", () => {
  const s = new DrivingSession(net, lessons[0]!, true);
  s.speed = 30 / 3.6;
  const left = { ...idle, steering: -1 };
  drive(s, 18, { ...idle, steering: 1 });
  drive(s, 6, left);
  assert.ok(s.pose(left).curvature < 0);
  drive(s, 12, left);
  const release = s.yaw;
  drive(s, 12);
  assert.ok(Math.abs(s.yaw - release) < (2.5 * Math.PI) / 180);
  assert.ok(!s.finished);
});

test("braking to a halt requires releasing Down before reversing", () => {
  const s = new DrivingSession(net, lessons[0]!, true);
  const down = { ...idle, down: true };
  drive(s, 60, forward);
  assert.ok(s.speed > 0);
  assert.ok(s.pose(down).braking);
  drive(s, 60, down);
  assert.equal(s.speed, 0);
  const stopped = s.pose(down);
  assert.ok(stopped.braking && stopped.travel > 0);
  drive(s, 1);
  assert.ok(!s.pose(idle).braking);
  drive(s, 10, down);
  assert.ok(s.speed < 0);
  assert.ok(!s.pose(down).braking);
  assert.ok(s.pose(down).travel < stopped.travel);
  assert.ok(s.pose(forward).braking);
});

test("Gärtnerstraße counts a full stop only within the model's last three metres", () => {
  for (const target of [4, 2]) {
    const s = new DrivingSession(net, lessons[6]!, false);
    // At 8 m/s², the braking distance from the current speed is v² / 16.
    driveUntil(s, () => s.remaining - s.speed ** 2 / 16 <= target, forward);
    driveUntil(s, () => s.speed === 0, { ...idle, brake: true });
    assert.ok(Math.abs(s.remaining - target) < 0.25);
    assert.ok(s.remaining > 0);
    assert.equal(s.remaining <= 3, target <= 3);
    driveUntil(s, () => s.remaining === 0, forward);
    assert.equal(s.crossed, true);
    assert.deepEqual(s.errors, target <= 3 ? [] : ["STOP 线前没有完全停稳"]);
  }
});

test("crossing on simulated red reports once in a lesson and is ungraded in free drive", () => {
  for (const free of [false, true]) {
    const s = new DrivingSession(net, lessons[0]!, free);
    driveUntil(s, () => s.remaining === 0, forward);
    drive(s, 10, forward); // Keep moving across the line to catch duplicate events.
    assert.equal(s.remaining, 0);
    assert.equal(s.finished, false);
    assert.deepEqual(s.errors, free ? [] : ["红灯越线"]);
  }
});

for (const free of [false, true]) {
  test(`Odessa-Ring right turn in ${free ? "free drive" : "lesson 8"} checks the indicator`, () => {
    for (const signal of [false, true]) {
      const lesson = lessons[7]!;
      const s = new DrivingSession(net, lesson, free);
      drive(s, 240); // Wait four seconds so the approach crosses on green.
      driveUntil(s, () => s.speed >= 9, forward);
      if (signal) s.signal(1);
      // Coast 8 m beyond the stop line, then unwind the steering just
      // before reaching the heading of the exit lane.
      driveUntil(s, () => s.pose(idle).travel >= lesson.run + 8);
      driveUntil(s, () => s.yaw >= lesson.yaw - 0.09, {
        ...idle,
        steering: 1,
      });
      driveUntil(
        s,
        () => local(s.p, lesson.gate, lesson.yaw).ahead >= 0,
        forward,
      );
      assert.equal(s.currentRoad.id, 240615971);
      assert.equal(s.finished, !free);
      assert.deepEqual(s.errors, signal ? [] : ["右转前未打转向灯"]);
    }
  });
}
