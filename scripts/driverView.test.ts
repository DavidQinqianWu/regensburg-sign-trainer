import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { driverCabin, headTurn } from "../src/driverView.ts";
import { viewFor } from "../src/examiner.ts";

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
