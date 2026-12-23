import test from "node:test";
import assert from "node:assert/strict";
import { move } from "#core/algorithms/roads/geometry.ts";
import { cityDrive } from "../fixtures/cityDrive.ts";

function alleyDrive() {
  const drive = cityDrive();
  const sign = drive.traffic.signs.find((s) => s.code === "267")!;
  const alley = drive.city.roads.find((r) => r.id === sign.candidateWay)!;
  assert.ok(alley.noEntryIndex !== undefined);
  const [x, z] = alley.points[alley.noEntryIndex]!;
  return { ...drive, alley, x, z };
}

// Approach each end from the east and turn with the same keys as the browser.
function approach(end: "east" | "west", turn = true) {
  const { net, alley, session, tick, examiner, z } = alleyDrive();
  const node = end === "east" ? alley.nodeIds![0] : alley.nodeIds!.at(-1);
  const segment = net.segments.find(
    (s) => s.road !== alley && s.road.nodeIds![s.i + 1] === node,
  )!;
  session.spawn(segment, segment.length - 26);
  const x = segment.b[0];
  for (let i = 0; i < 900; i++) {
    const keys = new Set<string>();
    if (session.speed < 4) keys.add("ArrowUp");
    const remaining = session.p[0] - x;
    if (turn && remaining < 10) {
      if (!session.indicator) session.signal(1);
      if (remaining > 8) keys.add("LookRight");
      else if (remaining > 6) keys.add("KeyC");
      else if (remaining < 5.4 && session.yaw < -0.063) keys.add("ArrowRight");
    }
    tick(keys);
    if (turn ? session.p[1] < z - 10 : remaining < -12) break;
  }
  assert.equal(session.finished, false);
  assert.equal(session.currentRoad, turn ? alley : segment.road);
  return examiner;
}

test("the signed end records one no-entry event and its exact replay frame", () => {
  const { findings, frames } = approach("west");
  assert.equal(findings.length, 1);
  const event = findings[0]!;
  assert.equal(event.kind, "error");
  assert.match(event.message, /禁止驶入/);
  assert.match(event.basis, /267/);
  const frame = frames.find((f) => f.t === event.t)!;
  assert.deepEqual(frame.p, event.p);
  assert.equal(frame.way, event.way);
  assert.ok(Math.cos(frame.yaw) > 0.9);
  assert.deepEqual(approach("west").findings, findings);
});

test("the legal entrance, passing the blocked end and leaving normally are unpenalized", () => {
  assert.deepEqual(approach("east").findings, []);
  assert.deepEqual(approach("west", false).findings, []);
  const { session, alley, x, z, pose, examiner } = alleyDrive();
  session.currentRoad = alley;
  for (let d = -10; d <= 4; d++) pose([x, z + d], Math.PI);
  assert.equal(examiner.findings.length, 0);
});

test("the mouth is not the sign line, backing out is safe, a fresh entry counts again", () => {
  const { session, alley, x, z, pose, examiner } = alleyDrive();
  session.currentRoad = alley;
  for (const d of [4, 2, 0.1, 0]) pose([x, z + d], 0);
  pose([x, z], 0, 0);
  pose([x, z + 4], 0, -2);
  assert.equal(examiner.findings.length, 0);
  for (let entry = 1; entry <= 2; entry++) {
    pose([x, z + 6], -Math.PI / 2);
    for (const d of [4, 2, 0, -1, -3]) pose([x, z + d], 0);
    pose([x, z - 3], 0, 0);
    pose([x, z - 2], 0, -1);
    pose([x, z - 8], 0);
    assert.equal(examiner.findings.length, entry);
    assert.match(examiner.findings.at(-1)!.message, /禁止驶入/);
  }
});

test("inside the alley only sustained forward motion against traffic counts", () => {
  const { session, alley, x, z, pose, examiner } = alleyDrive();
  session.currentRoad = alley;
  for (let d = 10; d < 20; d++) pose([x, z - d], Math.PI, -2);
  for (let d = 20; d <= 24; d++) pose([x, z - d], 0);
  assert.equal(examiner.findings.length, 0);
  for (let d = 25; d <= 42; d++) pose([x, z - d], 0);
  assert.equal(examiner.findings.length, 1);
  assert.match(examiner.findings[0]!.message, /逆行/);
});

test("an ambiguous sideways heading is still ungraded", () => {
  const { session, alley, x, z, pose, examiner } = alleyDrive();
  session.currentRoad = alley;
  pose([x, z - 15], Math.PI / 2);
  assert.deepEqual(
    examiner.findings.map((f) => f.kind),
    ["skip"],
  );
});

test("the complete one-way ring reports continuous clockwise driving once", () => {
  const { session, pose, net, examiner } = cityDrive();
  const arcs = net.segments.filter((s) => s.road.roundabout);
  session.currentRoad = arcs[0]!.road;
  for (const s of arcs.reverse())
    pose(move(s.a, s.yaw, s.length / 2), s.yaw + Math.PI);
  assert.equal(examiner.findings.length, 1);
  assert.match(examiner.findings[0]!.message, /环岛.*逆行/);
});
