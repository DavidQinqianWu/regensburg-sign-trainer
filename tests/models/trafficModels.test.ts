import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { footprint } from "#core/algorithms/traffic/trafficFootprint.ts";
import { createBus } from "#web/models/vehicles/bus.ts";
import { createCar } from "#web/models/vehicles/car.ts";
import { createChild } from "#web/models/people/child.ts";
import { createCyclist } from "#web/models/people/cyclist.ts";
import { createPedestrian } from "#web/models/people/pedestrian.ts";
import { createSchoolBus } from "#web/models/vehicles/schoolBus.ts";
import { createTruck } from "#web/models/vehicles/truck.ts";

function bounds(body: T.Group) {
  return new T.Box3().setFromObject(body, true);
}

test("walkers and cyclist keep contact with the road across a stride or pedal cycle", () => {
  for (const model of [createPedestrian(), createChild(), createCyclist()]) {
    const { body } = model;
    const height = bounds(body).max.y;
    assert.ok(
      body.name === "Schoolchild"
        ? height > 1.1 && height < 1.4
        : height > 1.6 && height < 1.95,
    );
    for (let i = 0; i < 24; i++) {
      model.updateMotion(i * 0.23, true);
      assert.ok(Math.abs(bounds(body).min.y) < 0.001, body.name);
    }
    model.updateMotion(0, false);
    assert.equal(bounds(body).max.y, height);
  }
});

test("the showroom palettes recolour only the selected model", () => {
  for (const [create, count] of [
    [createPedestrian, 8],
    [createCar, 12],
    [createTruck, 6],
    [createBus, 6],
  ] as const) {
    const first = create(),
      second = create();
    assert.equal(new Set(first.palette.map(([, color]) => color)).size, count);
    let painted = false;
    first.body.traverse((part) => {
      if (part instanceof T.Mesh && part.material === first.paint)
        painted = true;
    });
    assert.ok(painted);
    first.paint.color.setHex(first.palette[1][1]);
    assert.equal(second.paint.color.getHex(), second.palette[0][1]);
  }
});

for (const [create, length] of [
  [createCar, footprint.car.length],
  [createSchoolBus, footprint.schoolBus.length],
  [createTruck, footprint.truck.length],
  [createBus, footprint.bus.length],
] as const) {
  test(
    create.name +
      " stays at road level with independent brake and indicator lights",
    () => {
      const { body, updateMotion, updateLights } = create();
      const box = bounds(body);
      assert.ok(Math.abs(box.min.y) < 0.001);
      assert.ok(Math.abs(box.max.z - length / 2) < 0.03);
      assert.ok(Math.abs(box.min.z + length / 2) < 0.03);
      const lamps = new Map<
        string,
        T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
      >();
      body.traverse((part) => {
        if (part instanceof T.Mesh && part.material.name)
          lamps.set(part.material.name, part);
      });
      const left = lamps.get("left")!,
        right = lamps.get("right")!,
        brake = lamps.get("brake")!;
      assert.ok(new T.Box3().setFromObject(left, true).max.x < 0);
      assert.ok(new T.Box3().setFromObject(right, true).min.x > 0);
      const dim = brake.material.color.getHex();
      updateLights(true, -1);
      assert.ok(left.material.visible && !right.material.visible);
      assert.notEqual(brake.material.color.getHex(), dim);
      updateLights(false, 1, true);
      assert.ok(
        !left.material.visible &&
          right.material.visible &&
          lamps.get("reverse")!.material.visible,
      );
      assert.equal(brake.material.color.getHex(), dim);
      updateMotion(2, 0.05);
      updateMotion(0, 0);
      assert.deepEqual(bounds(body), box);
    },
  );
}
