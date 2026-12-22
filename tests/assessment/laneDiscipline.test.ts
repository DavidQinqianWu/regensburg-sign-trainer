import test from "node:test";
import assert from "node:assert/strict";
import { cityCycleTrack } from "#core/practice/cityPaths.ts";
import { cityDrive, net } from "../fixtures/cityDrive.ts";

function north(x: number) {
  const drive = cityDrive();
  const { session: car, tick } = drive;
  car.currentRoad = net.roads.find((r) => r.name === "彩霞北路")!;
  car.p = [x, -25];
  car.yaw = 0;
  car.speed = 5;
  tick(new Set(), 0);
  function roll(frames: number, ...pressed: string[]) {
    for (let i = 0; i < frames; i++) {
      const keys = new Set(pressed);
      if (car.speed < 5) keys.add("ArrowUp");
      tick(keys);
    }
  }
  return { ...drive, roll };
}

test("the disappearing lane cannot keep going through opposing traffic and silently bypass STOP", () => {
  for (const x of [0, 3.3]) {
    const { session, examiner, roll } = north(x);
    roll(1010);
    assert.ok(session.p[1] < -109 && !session.finished);
    assert.deepEqual(
      examiner.findings.map((f) => [f.kind, f.message]),
      x === 0
        ? [
            ["error", "左车道结束后未合流，越过双实线驶入对向车道"],
            ["skip", "越线时未匹配到本方向车道"],
          ]
        : [["error", "STOP 线前没有完全停稳"]],
    );
    for (const finding of examiner.findings) {
      const frame = examiner.frames.find((f) => f.t === finding.t)!;
      assert.deepEqual(frame.p, finding.p);
      assert.equal(frame.lane, x === 0 ? null : 0);
    }
  }
});

test("a merge across a dashed divider accepts advance checks and detects late ones", () => {
  for (const mode of ["early", "late", "late-signal"]) {
    const { session, examiner, roll } = north(0);
    if (mode !== "late-signal") session.signal(1);
    if (mode !== "late") {
      roll(15, "LookRight");
      roll(15, "KeyC");
    }
    roll(15);
    roll(12, "ArrowRight");
    if (mode === "late-signal") session.signal(1);
    if (mode === "late") {
      roll(11, "ArrowRight", "LookRight");
      roll(11, "ArrowRight", "KeyC");
    } else roll(22, "ArrowRight");
    roll(75);
    roll(34, "ArrowLeft");
    roll(550);
    assert.ok(session.p[1] < -75 && Math.abs(session.p[0] - 3.3) < 0.3);
    assert.deepEqual(
      examiner.findings.map((f) => f.message),
      mode === "late"
        ? ["变道后视镜观察过晚", "变道过肩观察过晚"]
        : mode === "late-signal"
          ? ["变道转向灯开启过晚"]
          : [],
    );
  }
});

test("the approach solid begins 13 m before its control and ends at the bar", () => {
  for (const [z, solid] of [
    [27, false],
    [20, true],
    [10.5, false],
  ] as const) {
    const { pose, examiner } = cityDrive();
    pose([3.3, z], 0);
    pose([1.66, z - 0.1], 0);
    pose([1.2, z - 0.2], 0);
    pose([0, z - 0.3], 0);
    assert.equal(
      examiner.findings.filter((f) => f.message === "越过同向车道实线").length,
      Number(solid),
    );
  }
});

test("a gradual change across a dashed line does not count as prolonged straddling", () => {
  const { pose, session, examiner } = cityDrive();
  session.signal(1);
  pose([0, 70], 0, 0, new Set(["LookRight"]), 0.3);
  pose([0, 70], 0, 0, new Set(["KeyC"]), 0.3);
  pose([0, 70], 0, 0, new Set(), 0.3);
  for (let i = 1; i <= 240; i++)
    pose(
      [(3.3 * i) / 240, 70 - i / 6],
      Math.atan(3.3 / 40),
      10,
      new Set(),
      1 / 60,
    );
  assert.deepEqual(examiner.findings, []);
});

test("sustained straddling and driving into the opposite lane differ from a correction or reverse", () => {
  for (const [x, speed, expected] of [
    [1.65, 5, "持续压车道分隔线行驶"],
    [4.55, 5, "持续压道路边线行驶"],
    [-3.3, 5, "持续在对向车道行驶"],
    [-3.3, -2, ""],
  ] as const) {
    const { pose, examiner } = cityDrive();
    for (let i = 0; i <= 4; i++) pose([x, 50 - i], 0, speed);
    assert.equal(examiner.findings.length, 0);
    for (let i = 5; i <= 19; i++) pose([x, 50 - i], 0, speed);
    assert.deepEqual(
      examiner.findings.map((e) => e.message),
      expected ? [expected] : [],
    );
  }
  const { pose, examiner, session } = cityDrive();
  session.currentRoad = net.roads.find((r) => r.name === "虹桥路")!;
  for (let x = -76; x < -64; x++) pose([x, -1.75], Math.PI / 2);
  assert.deepEqual(
    examiner.findings.map((f) => f.message),
    ["持续在对向车道行驶"],
  );
});

test("leaving the side street along the red track is distinct from crossing it", () => {
  const track = cityCycleTrack(net.roads)!;
  for (const crossing of [true, false]) {
    const { pose, examiner, session } = cityDrive();
    session.currentRoad = net.roads.find((r) => r.name === "虹桥路")!;
    if (crossing) {
      for (let i = 0; i < 8; i++) pose([track.x + 3 - i, -1.75], -Math.PI / 2);
      assert.deepEqual(examiner.findings, []);
      assert.equal(session.finished, false);
    } else {
      pose([track.x, -2], -Math.PI / 2);
      pose([track.x, -4.2], 0);
      assert.equal(session.finished, true);
      assert.deepEqual(
        examiner.findings.map((f) => f.message),
        ["驶入自行车道"],
      );
    }
  }
});
