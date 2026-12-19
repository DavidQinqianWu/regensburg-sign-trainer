import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { practiceMap } from "../src/practiceMap.ts";
import { practicePark } from "../src/practicePark.ts";
import {
  distance,
  mapPoint,
  move,
  roadNetwork,
  type Point,
} from "../src/roads.ts";

const { city, traffic } = practiceMap();
const net = roadNetwork(city);
const park = practicePark(net, traffic);

test("roadside details share four batches and leave the pavement and approaches clear", () => {
  assert.ok(park.children.length <= 4);
  let lamps = 0,
    posts = 0,
    trees = 0;
  for (const mesh of park.children) {
    assert.ok(mesh instanceof T.InstancedMesh);
    const matrix = new T.Matrix4();
    mesh.geometry.computeBoundingBox();
    const bounds = new T.Box3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      bounds.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
      const { x, z } = bounds.getCenter(new T.Vector3());
      const height = bounds.max.y - bounds.min.y;
      // Only inspect ground-contacting upright parts, not the overhanging lights.
      if (bounds.min.y > 0 || height < 1) continue;
      if (height > 7) lamps++;
      else if (height > 2) trees++;
      else posts++;
      const p: Point = [x, z];
      assert.ok(net.nearest(p).gap >= 2);
      assert.ok(net.junctions.every((q) => distance(p, q) >= 15.99));
      assert.ok(net.crossings.every((c) => distance(p, c.point) >= 9.99));
      assert.ok(traffic.signs.every((s) => distance(p, mapPoint(s)) >= 4.99));
    }
  }
  assert.ok(lamps >= 10 && posts >= 10 && trees > lamps);
});

test("roadside details never obscure the sign face on straight approaches", () => {
  const ray = new T.Raycaster();
  for (const s of traffic.signs) {
    const p = mapPoint(s);
    const yaw = (s.heading! * Math.PI) / 180;
    for (const d of [10, 25, 50]) {
      const [x, z] = move(p, yaw, -d, -2.3);
      if (net.nearest([x, z]).gap > 0) continue;
      const eye = new T.Vector3(x, 1.32, z);
      for (const side of [-0.5, 0.5]) {
        const [tx, tz] = move(p, yaw, 0, side);
        const dir = new T.Vector3(tx, s.stack ? 3.45 : 2.15, tz).sub(eye);
        ray.far = dir.length();
        ray.set(eye, dir.normalize());
        assert.equal(
          ray.intersectObject(park, true).length,
          0,
          s.id + " at " + d + " m",
        );
      }
    }
  }
});
