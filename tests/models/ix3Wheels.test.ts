import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { CAR_LENGTH } from "#core/config.ts";
import { createWheels } from "#web/models/ix3/wheels.ts";

const scale = CAR_LENGTH / 4.734;
const quarterTurn = (Math.PI * 0.365 * scale) / 2;
function build() {
  return createWheels(new T.Texture(), new T.MeshBasicMaterial());
}

test("positive and negative travel roll all four tyres forward and back in world metres", () => {
  const { wheels, updateWheels } = build();
  for (const sign of [-1, 1]) {
    updateWheels(sign * quarterTurn, 0);
    for (const wheel of wheels.children) {
      const rolling = wheel.getObjectByName("rolling wheel")!;
      const top = rolling
        .localToWorld(new T.Vector3(0, 1, 0))
        .sub(wheel.position);
      assert.ok(top.distanceTo(new T.Vector3(0, 0, -sign)) < 1e-10);
      const normal = rolling.getWorldDirection(new T.Vector3());
      assert.ok(Math.abs(normal.x - Math.sign(wheel.position.x)) < 1e-10);
    }
  }
});

test("the front wheel axes intersect at the same turn centre on the unsteered rear axle", () => {
  const { wheels, updateWheels } = build();
  for (const radius of [-5.2, 5.2]) {
    updateWheels(quarterTurn, 1 / radius);
    for (const wheel of wheels.children) {
      const normal = wheel.getWorldDirection(new T.Vector3());
      const { x, z } = wheel.position;
      if (z > 0) {
        assert.ok(Math.abs(normal.z) < 1e-10);
      } else {
        const centre = scale * (x + ((1.374 - z) * normal.x) / normal.z);
        assert.ok(Math.abs(centre - radius) < 1e-10);
      }
      const bounds = new T.Box3().setFromObject(wheel, true);
      assert.ok(Math.abs(bounds.min.y) < 0.001);
      assert.ok(x > 0 ? bounds.min.x > 0.52 : bounds.max.x < -0.52);
      assert.ok(bounds.min.z > z - 0.412 && bounds.max.z < z + 0.412);
    }
  }
});

test("steering at rest preserves spin, calipers never roll and replay seeks are absolute", () => {
  const { wheels, updateWheels } = build();
  const rollers = wheels.children.map((w) =>
    w.getObjectByName("rolling wheel")!,
  );
  const brakes = wheels.children.map((w) => w.getObjectByName("caliper")!);
  const pose = (parts: T.Object3D[]) => {
    wheels.updateMatrixWorld(true);
    return parts.map((part) => part.matrixWorld.toArray());
  };
  updateWheels(13, 0);
  const phase = rollers.map((r) => r.rotation.z);
  const straight = pose(brakes);
  updateWheels(13, -0.15);
  assert.deepEqual(
    rollers.map((r) => r.rotation.z),
    phase,
  );
  const turned = pose(brakes);
  assert.notDeepEqual(turned, straight);
  const target = pose(rollers);
  updateWheels(-700, -0.15);
  assert.deepEqual(pose(brakes), turned);
  updateWheels(0, 0.18);
  updateWheels(13, -0.15);
  assert.deepEqual(pose(rollers), target);
});
