import assert from "node:assert/strict";
import test from "node:test";
import { visibleErrors } from "#core/algorithms/assessment/examiner.ts";
import { streetStart } from "#core/practice/cityStreets.ts";
import { cityDrive, net } from "../fixtures/cityDrive.ts";

function courtDrive() {
  const drive = cityDrive();
  const start = streetStart(net, "court")!;
  const segment = net.segments.find(
    (s) => s.road.id === start.way && s.i === start.segment,
  )!;
  drive.session.spawn(segment, start.at, start.reverse);
  return drive;
}

// From the actual street start, hold about 4 m/s and steer through a
// quarter turn. Check the car has cleared the junction in the intended lane.
function depart(side: -1 | 1, signal: boolean) {
  const { session, tick, examiner } = courtDrive();
  const [x, z] = session.currentRoad.points.at(-1)!;
  const lane = z - side * 1.75;
  for (let i = 0; i < 1200 && !session.finished; i++) {
    const keys = new Set<string>();
    if (session.speed < 4) keys.add("ArrowUp");
    const distance = lane - session.p[1];
    if (signal && distance < 13 && distance > 7) {
      if (!session.indicator) session.signal(side);
      keys.add(distance > 10 ? "LookRear" : side === 1 ? "KeyC" : "KeyZ");
    }
    if (distance < 5.45 && side * (session.yaw - Math.PI) < Math.PI / 2 - 0.063)
      keys.add(side === 1 ? "ArrowRight" : "ArrowLeft");
    tick(keys);
    if (side * (x - session.p[0]) > 12) break;
  }
  assert.equal(session.finished, false);
  assert.ok(side * (x - session.p[0]) > 12);
  assert.ok(Math.abs(session.p[1] - lane) < 0.5);
  assert.equal(session.currentRoad.name, "环城路");
  return examiner;
}

test("the prohibited departure is recorded exactly once even with correct observation and live feedback off", () => {
  const { findings, frames } = depart(-1, true);
  assert.equal(findings.length, 1);
  const event = findings[0]!;
  assert.match(event.message, /强制右转/);
  assert.equal(event.road, "南苑街");
  assert.match(event.basis, /209.*左转.*环城路/);
  const frame = frames.find((f) => f.t === event.t)!;
  assert.deepEqual(frame.p, event.p);
  assert.ok(Math.sin(frame.yaw) > 0.9);
  assert.deepEqual(visibleErrors(findings, frame.t, false, false), []);
  assert.deepEqual(visibleErrors(findings, frame.t, true, false), [event]);
  assert.deepEqual(visibleErrors(findings, frame.t, false, true), [event]);
  assert.deepEqual(visibleErrors(findings, frame.t - 0.1, false, true), []);
  assert.deepEqual(
    depart(-1, false).findings.map((f) => f.message),
    [event.message],
  );
});

test("the required right turn still checks the mirror, shoulder and indicator", () => {
  assert.deepEqual(depart(1, true).findings, []);
  assert.deepEqual(
    depart(1, false).findings.map((f) => f.message),
    ["右转前缺少后视镜观察", "右转前缺少过肩观察", "右转前未打转向灯"],
  );
});

test("pausing over the junction and backing out does not count as a departure", () => {
  const { pose, examiner } = courtDrive();
  pose([-76.5, 110], Math.PI);
  pose([-76.5, 113], Math.PI, 0);
  pose([-74, 116], Math.PI / 2);
  pose([-74, 116], Math.PI / 2, 0);
  pose([-75, 115], Math.PI, -2);
  pose([-76.5, 110], Math.PI, -2);
  assert.equal(examiner.findings.length, 0);
  // A fresh start on the final approach must re-arm even from rest.
  pose([-76.5, 110], Math.PI, 0);
  pose([-76.5, 113], Math.PI);
  pose([-70, 117.75], Math.PI / 2);
  assert.equal(examiner.findings.length, 1);
  assert.match(examiner.findings[0]!.message, /强制右转/);
});

test("through traffic on either side of the main road has no turn obligation", () => {
  for (const sign of [-1, 1]) {
    const { pose, session, examiner } = cityDrive();
    session.currentRoad = net.roads.find((r) => r.name === "环城路")!;
    for (let k = -12; k <= 12; k++)
      pose([-75 + sign * k, 116 + sign * 1.75], (sign * Math.PI) / 2);
    assert.equal(session.finished, false);
    assert.deepEqual(examiner.findings, []);
  }
});

test("a slow turn can lose its edge briefly without reporting both an unknown action and a violation", () => {
  const { pose, session, examiner } = courtDrive();
  pose([-76.5, 110], Math.PI);
  pose([-76.5, 114], Math.PI);
  // Neither axis matches when the car has crossed the centre line on a diagonal.
  pose([-75.5, 116.5], Math.PI * 0.76, 2, new Set(), 0.5);
  assert.equal(session.currentEdge, undefined);
  pose([-70, 117.75], Math.PI / 2);
  assert.deepEqual(
    examiner.findings.map((f) => f.kind),
    ["error"],
  );
  assert.match(examiner.findings[0]!.message, /强制右转/);
});
