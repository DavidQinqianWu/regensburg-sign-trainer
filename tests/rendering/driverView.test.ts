import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { driverCabin, headTurn } from "#web/rendering/driverView.ts";
import { pan, mouseView, type Look } from "#core/algorithms/driving/look.ts";
import { guideText } from "#web/pages/drive/lookGuide.ts";
import { cityDrive } from "../fixtures/cityDrive.ts";
import { viewFor } from "#core/algorithms/assessment/examiner.ts";
import { observationCue } from "#core/algorithms/assessment/observation.ts";
import { mirrorTargets } from "#web/rendering/sideMirrors.ts";

test("Z and C pan in opposite directions and return to forward at rest", () => {
  for (const [key, side] of [
    ["KeyZ", -1],
    ["KeyC", 1],
  ] as const) {
    const view = viewFor(new Set([key]));
    const glance = headTurn();
    assert.equal(glance("chase", 0), 0);
    const mid = glance(view, 0.072);
    const end = glance(view, 0.18);
    assert.ok(side * mid > 0 && side * mid < side * end);
    assert.ok(side * end > Math.PI / 2 && side * end < Math.PI * 0.75);
    assert.equal(glance(view, 1), end);
    assert.equal(glance("chase", 1.17), 0);
    assert.equal(glance(view, 1.18, true), end);
    assert.equal(glance("rear", 1.19), 0);
    assert.equal(glance(view, 1.2, true), end);
    assert.equal(glance("chase", 0), 0);
  }
});

test("the car-mounted camera turns about the same eye without steering the car", () => {
  const rig = driverCabin();
  const camera = new T.PerspectiveCamera();
  const vehicle = new T.Group();
  vehicle.position.set(7, 4, 13);
  vehicle.rotation.set(0.06, -1.23, 0, "YXZ");
  const original = vehicle.quaternion.clone();
  const glance = headTurn();
  rig.place(camera, vehicle, 0, 0);
  const pivot = camera.position.clone();
  assert.ok(
    pivot
      .clone()
      .sub(vehicle.position)
      .applyQuaternion(original.clone().invert()).x < 0,
  );
  for (const [view, side] of [
    ["leftShoulder", -1],
    ["rightShoulder", 1],
  ] as const) {
    rig.place(camera, vehicle, glance(view, 2, true), 0.14);
    const ray = camera
      .getWorldDirection(new T.Vector3())
      .applyQuaternion(original.clone().invert());
    assert.ok(ray.x * side > 0.85 && ray.z > 0.25);
    assert.deepEqual(camera.position, pivot);
    assert.ok(vehicle.quaternion.equals(original));
  }
});

test("mouse pitch and yaw move only the eye and require a level over-shoulder view", () => {
  const rig = driverCabin(),
    car = new T.Group(),
    camera = new T.PerspectiveCamera();
  const centre = { yaw: 0, pitch: 0 };
  rig.place(camera, car, 0, 0);
  const pivot = camera.position.clone();
  for (const sign of [-1, 1]) {
    const look = pan(centre, sign * 500, -sign * 100);
    assert.equal(mouseView(look), sign < 0 ? "leftShoulder" : "rightShoulder");
    rig.place(camera, car, look.yaw, 0, look.pitch);
    const ray = camera.getWorldDirection(new T.Vector3());
    assert.ok(ray.x * sign > 0 && ray.y * sign > 0 && ray.z > 0);
    assert.deepEqual(camera.position, pivot);
    assert.ok(car.quaternion.equals(new T.Quaternion()));
    const high = pan(look, sign * 500, -sign * 500);
    assert.equal(mouseView(high), "chase");
    assert.deepEqual(pan(high, sign * 500, -sign * 500), high);
    assert.equal(mouseView(pan(centre, sign * 100, 0)), "chase");
  }
});

test("a mouse shoulder check counts in a turn and replay preserves its angles", () => {
  for (const [dx, seconds, expected] of [
    [500, 0.25, []],
    [-500, 0.25, ["右转前缺少过肩观察"]],
    [500, 0.05, ["右转过肩观察时间过短"]],
  ] as const) {
    let look: Look | undefined;
    const { session, examiner, pose } = cityDrive(() => look);
    session.time = 8;
    pose([3.3, 9], 0, 3);
    // Stop at an angle that is outside the old approach sampling threshold.
    pose([3.3, 8], 0.2, 0);
    session.signal(1);
    look = pan({ yaw: 0, pitch: 0 }, dx, 25);
    pose([3.3, 8], 0.2, 0, new Set(["LookRight"]));
    assert.equal(examiner.frames.at(-1)?.view, "rightMirror");
    assert.equal(examiner.frames.at(-1)?.look, undefined);
    pose([3.3, 8], 0.2, 0, new Set(), 0.2);
    const record = examiner.frames.at(-1)!;
    assert.equal(record.keys, "");
    assert.equal(record.view, mouseView(look));
    look = undefined;
    pose([3.3, 8], 0.2, 0, new Set(), seconds);
    pose([3.3, 7], 0.2, 2);
    pose([4, 5], 0.43, 3);
    pose([6, 3], 0.95, 3);
    pose([8, 1.75], Math.PI / 2, 4);
    assert.deepEqual(record.look, pan({ yaw: 0, pitch: 0 }, dx, 25));
    assert.deepEqual(
      examiner.findings.map((f) => f.message),
      expected,
    );
    assert.deepEqual(session.errors, []);
  }
});

test("the mouse reaches each real mirror and then the shoulder with less travel", () => {
  const centre = { yaw: 0, pitch: 0 };
  const rig = driverCabin();
  const vehicle = new T.Group();
  const camera = new T.PerspectiveCamera();
  for (const { side, position, yaw, pitch } of mirrorTargets) {
    const mirror = side < 0 ? "leftMirror" : "rightMirror";
    const horizontal = pan(centre, side * (side < 0 ? 178 : 211), 0);
    assert.equal(mouseView(horizontal), mirror);
    assert.equal(mouseView({ yaw, pitch }), mirror);
    assert.equal(mouseView({ yaw, pitch: 0.4 }), "chase");
    assert.equal(mouseView({ yaw, pitch: -0.7 }), "chase");
    const shoulder = pan(centre, side * 290, 0);
    assert.equal(
      mouseView(shoulder),
      side < 0 ? "leftShoulder" : "rightShoulder",
    );
    assert.equal(mouseView(pan(centre, side * 290, 0, 1)), mirror);
    assert.equal(mouseView(pan(centre, side * 230, 0, 2)), mouseView(shoulder));
    rig.place(camera, vehicle, yaw, 0, pitch);
    rig.cabin.updateMatrixWorld();
    const ray = new T.Raycaster(
      camera.position,
      camera.getWorldDirection(new T.Vector3()),
    );
    const hit = ray.intersectObject(rig.cabin)[0]!;
    assert.ok(hit.point.distanceTo(position) < 1e-5);
    assert.ok(
      hit.object instanceof T.Mesh &&
        hit.object.material.map?.isRenderTargetTexture,
    );
  }
});

test("one continuous mouse pan records mirror and shoulder separately before turning right", () => {
  for (const [mode, expected] of [
    ["both", []],
    ["skip", ["右转前缺少后视镜观察"]],
    ["sweep", ["右转后视镜观察时间过短"]],
    ["wrong", ["右转前缺少后视镜观察"]],
    ["short-shoulder", ["右转过肩观察时间过短"]],
  ] as const) {
    let look: Look = { yaw: 0, pitch: 0 };
    const { session, examiner, pose } = cityDrive(() => look);
    session.time = 8;
    pose([3.3, 9], 0, 3);
    pose([3.3, 8], 0.2, 0);
    session.signal(1);
    const dx = mode === "skip" ? 0 : mode === "wrong" ? -178 : 210;
    look = pan(look, dx, 0);
    pose([3.3, 8], 0.2, 0);
    const index = examiner.frames.length - 1;
    const start = session.time;
    look = pan(look, 300 - dx, 0);
    pose([3.3, 8], 0.2, 0, new Set(), mode === "sweep" ? 0.05 : 0.12);
    const shoulder = session.time;
    look = { yaw: 0, pitch: 0 };
    pose([3.3, 8], 0.2, 0, new Set(), mode === "short-shoulder" ? 0.05 : 0.2);
    pose([3.3, 7], 0.2, 2);
    pose([4, 5], 0.43, 3);
    pose([6, 3], 0.95, 3);
    pose([8, 1.75], Math.PI / 2, 4);
    assert.deepEqual(
      examiner.findings.map((f) => f.message),
      expected,
      mode,
    );
    if (mode === "both") {
      const { frames } = examiner;
      assert.deepEqual(
        frames.slice(index, index + 3).map((f) => f.view),
        ["rightMirror", "rightShoulder", "chase"],
      );
      assert.ok(frames.slice(index, index + 2).every((f) => f.look && !f.keys));
      assert.equal(
        observationCue("rightMirror", frames, index, start + 0.05, true),
        "右后视镜",
      );
      assert.equal(
        observationCue("rightMirror", frames, index, start + 0.1, true),
        "右后视镜 ✓",
      );
      assert.equal(
        observationCue(
          "rightShoulder",
          frames,
          index + 1,
          shoulder + 0.17,
          true,
        ),
        "右侧过肩 ✓",
      );
      assert.equal(
        observationCue(
          "rightShoulder",
          frames,
          index + 1,
          shoulder + 0.17,
          false,
        ),
        "右侧过肩",
      );
    }
  }
});

test("no level angle between a mirror and the side window is ignored", () => {
  for (const side of [-1, 1])
    for (let angle = 65; angle <= 125; angle++)
      for (const pitch of [-0.2, 0]) {
        const yaw = (side * angle * Math.PI) / 180;
        assert.notEqual(mouseView({ yaw, pitch }), "chase", yaw + " " + pitch);
      }
  assert.equal(mouseView({ yaw: -1.45, pitch: -0.5 }), "leftShoulder");
});

test("the guide names the missing look, counts down and asks again when it is too old", () => {
  let look: Look | undefined;
  const { session, examiner, pose } = cityDrive(() => look);
  const wait = (seconds: number) => {
    for (let t = 0; t < seconds - 1e-6; t += 0.1) pose([3.3, 60], 0, 0);
  };
  const guide = () => examiner.lookGuide;
  wait(0.2);
  assert.equal(guide(), undefined);
  session.signal(-1);
  wait(0.2);
  assert.deepEqual(guide(), {
    side: -1,
    mirror: "missing",
    shoulder: "missing",
  });
  look = { yaw: -1.14, pitch: -0.1 };
  wait(0.3);
  assert.equal(guideText(guide()!).left, undefined);
  look = { yaw: -1.5, pitch: 0 };
  wait(0.4);
  look = { yaw: 0, pitch: 0 };
  wait(0.1);
  const ready = guideText(guide()!);
  assert.ok(ready.left! > 4 && ready.left! < 5);
  wait(2);
  assert.ok(guideText(guide()!).left! < ready.left! - 1.8);
  wait(4);
  assert.equal(guide()!.shoulder, "expired");
  session.signal(-1);
  assert.equal(guide(), undefined);
});
