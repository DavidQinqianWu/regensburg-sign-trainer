import assert from "node:assert/strict";
import test from "node:test";
import { DrivingSession } from "../src/drivingSession.ts";
import { buildLessons } from "../src/lessons.ts";
import { roadNetwork, type Road } from "../src/roads.ts";
import roads from "./fixtures/driving-roads.json" with { type: "json" };

const net = roadNetwork({ roads: roads as Road[], heights: [] });
const lessons = buildLessons(net);
const idle = { up: false, down: false, brake: false, steering: 0 };
const forward = { ...idle, up: true };

function drive(s: DrivingSession, frames: number, input = idle) {
  for (let i = 0; i < frames; i++) s.advance(1 / 60, input);
}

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

test("braking to a halt requires releasing Down before reversing", () => {
  const s = new DrivingSession(net, lessons[0]!, true);
  const down = { ...idle, down: true };
  drive(s, 60, forward);
  assert.ok(s.speed > 0);
  drive(s, 60, down);
  assert.equal(s.speed, 0);
  drive(s, 1);
  drive(s, 10, down);
  assert.ok(s.speed < 0);
});

test("Gärtnerstraße counts a full stop only within the model's last three metres", () => {
  for (const frames of [170, 180]) {
    const s = new DrivingSession(net, lessons[6]!, false);
    drive(s, frames, forward);
    drive(s, 100, { ...idle, brake: true });
    assert.equal(s.speed, 0);
    assert.ok(s.remaining > 0);
    assert.equal(s.remaining <= 3, frames === 180);
    drive(s, 100, forward);
    assert.equal(s.crossed, true);
    assert.deepEqual(s.errors, frames === 180 ? [] : ["STOP 线前没有完全停稳"]);
  }
});

test("crossing on simulated red reports once in a lesson and is ungraded in free drive", () => {
  for (const free of [false, true]) {
    const s = new DrivingSession(net, lessons[0]!, free);
    drive(s, 310, forward);
    assert.equal(s.remaining, 0);
    assert.equal(s.finished, false);
    assert.deepEqual(s.errors, free ? [] : ["红灯越线"]);
  }
});

for (const free of [false, true]) {
  test(`Odessa-Ring right turn in ${free ? "free drive" : "lesson 8"} checks the indicator`, () => {
    for (const signal of [false, true]) {
      const s = new DrivingSession(net, lessons[7]!, free);
      drive(s, 240); // Wait four seconds so the approach crosses on green.
      drive(s, 190, forward);
      if (signal) s.signal(1);
      drive(s, 230); // Coast to the junction.
      drive(s, 88, { ...forward, steering: 1 });
      drive(s, 35, forward);
      assert.equal(s.currentRoad.id, 240615971);
      assert.equal(s.finished, !free);
      assert.deepEqual(s.errors, signal ? [] : ["右转前未打转向灯"]);
    }
  });
}
