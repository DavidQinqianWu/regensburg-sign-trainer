import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { CAR_LENGTH } from "#core/config.ts";
import { createTrainingCar } from "#web/models/ix3/trainingCar.ts";

// Supply untextured decals so the same model can be built without a DOM.
const material = new T.MeshBasicMaterial();
const decals = {
  badge: material,
  registration: material,
  name: material,
  shadow: new T.MeshBasicMaterial(),
};

for (const view of ["drive", "showroom"] as const) {
  test(`iX3 ${view} matches the stop offsets, axles and road surface`, () => {
    const { car } = createTrainingCar(view, decals);
    car.updateMatrixWorld(true);
    const bounds = new T.Box3();
    car.traverse((part) => {
      if (part instanceof T.Mesh && part.material !== decals.shadow) {
        bounds.expandByObject(part, true);
      }
    });
    const half = CAR_LENGTH / 2;
    assert.ok(Math.abs(bounds.min.z + half) < 0.005);
    assert.ok(Math.abs(bounds.max.z - half) < 0.005);
    assert.ok(Math.abs(bounds.min.y) < 0.001);
    const wheels = car.getObjectByName("iX3 wheels")!;
    assert.equal(wheels.children.length, 4);
    const axles = new Set(wheels.children.map((w) => w.position.z));
    assert.equal(axles.size, 2);
    assert.ok(
      Math.abs(Math.max(...axles) - Math.min(...axles) - 2.864) < 0.001,
    );
    for (const wheel of wheels.children) {
      assert.ok(
        Math.abs(new T.Box3().setFromObject(wheel, true).min.y) < 0.001,
      );
    }
  });
}

test("iX3 signals stay independent of the brakes and on the correct side", () => {
  const { car, updateLights } = createTrainingCar("drive", decals);
  function lamps(name: string) {
    const part = car.children.find(
      (child) => child instanceof T.Mesh && child.material.name === name,
    );
    assert.ok(part instanceof T.Mesh);
    return part;
  }
  const left = lamps("left"),
    right = lamps("right"),
    reverse = lamps("reverse"),
    brake = lamps("brake");
  assert.ok(new T.Box3().setFromObject(left, true).max.x < 0);
  assert.ok(new T.Box3().setFromObject(right, true).min.x > 0);
  const dark = brake.material.color.getHex();
  assert.ok(!left.material.visible && !right.material.visible);
  assert.ok(!reverse.material.visible);
  updateLights(true, -1, true);
  assert.ok(reverse.material.visible);
  assert.notEqual(brake.material.color.getHex(), dark);
  assert.ok(left.material.visible && !right.material.visible);
  updateLights(false, 1);
  assert.ok(!reverse.material.visible);
  assert.equal(brake.material.color.getHex(), dark);
  assert.ok(!left.material.visible && right.material.visible);
  updateLights(true, 0);
  assert.ok(!left.material.visible && !right.material.visible);
});
