import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { practicePark } from "#web/models/scenery/practicePark.ts";
import { distance, mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";

const { city, traffic } = practiceMap();
const net = roadNetwork(city);
const park = practicePark(net, traffic);

test("the small city keeps sparse landmarks away from approaches and signs", () => {
  assert.ok(park.children.length <= 3);
  let lamps = 0,
    instances = 0,
    trees = 0;
  for (const mesh of park.children) {
    assert.ok(mesh instanceof T.InstancedMesh);
    instances += mesh.count;
    const matrix = new T.Matrix4();
    mesh.geometry.computeBoundingBox();
    const bounds = new T.Box3();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
      bounds.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
      const { x, z } = bounds.getCenter(new T.Vector3());
      const height = bounds.max.y - bounds.min.y;
      // Only inspect ground-contacting upright parts, not the overhanging lights.
      if (bounds.min.y > net.height([x, z]) || height < 1) continue;
      if (height > 7) lamps++;
      else if (height > 2) trees++;
      const p: Point = [x, z];
      assert.ok(net.nearest(p).gap >= 2);
      assert.ok(net.junctions.every((q) => distance(p, q) >= 15.99));
      assert.ok(net.crossings.every((c) => distance(p, c.point) >= 9.99));
      assert.ok(traffic.signs.every((s) => distance(p, mapPoint(s)) >= 4.99));
    }
  }
  assert.ok(lamps > 0 && lamps <= 2);
  assert.ok(trees > 0 && trees <= 3);
  assert.ok(instances <= 40);
});

test("roadside details never obscure the sign face on straight approaches", () => {
  const ray = new T.Raycaster();
  for (const s of traffic.signs) {
    const p = mapPoint(s);
    const yaw = (s.heading! * Math.PI) / 180;
    for (const d of [10, 25, 50]) {
      const [x, z] = move(p, yaw, -d, -2.3);
      if (net.nearest([x, z]).gap > 0) continue;
      const eye = new T.Vector3(x, net.height([x, z]) + 1.32, z);
      for (const side of [-0.5, 0.5]) {
        const [tx, tz] = move(p, yaw, 0, side);
        const dir = new T.Vector3(
          tx,
          net.height(p) + (s.stack ? 3.45 : 2.15),
          tz,
        ).sub(eye);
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

// Sample the actual shared instance geometry above a point. The pavement
// itself belongs to practiceSurface and must not be occupied by furniture.
function fixtureHeight([x, z]: Point) {
  const ray = new T.Raycaster(new T.Vector3(x, 10, z), new T.Vector3(0, -1, 0));
  const hit = ray.intersectObject(park, true)[0];
  return hit && hit.point.y - net.height([x, z]);
}

test("both westbound and eastbound bus stops have a boarding area behind the clear sidewalk", () => {
  const stops = traffic.signs.filter((s) => s.code === "224");
  assert.equal(stops.length, 2);
  for (const s of stops) {
    const p = mapPoint(s),
      yaw = (s.heading! * Math.PI) / 180;
    const boarding = move(p, yaw, -5, 2.25);
    assert.ok(net.nearest(boarding).gap > 2.7);
    assert.ok(Math.abs(fixtureHeight(boarding)! - 0.12) < 0.01);
    for (const d of [-6, -5, -4])
      assert.equal(fixtureHeight(move(p, yaw, d, 0.5)), undefined);
  }
});

test("the school zebra leads to an unobstructed path", () => {
  const c = net.crossings.find((c) => c.road.id === 7 && c.zebra)!;
  const path = traffic.signs.find((s) => s.code === "239")!;
  assert.equal(path.candidateWay, null);
  assert.ok(distance(mapPoint(path), move(c.point, c.yaw, -1.7, -6)) < 0.01);
  for (const depth of [6, 12, 17.5, 19.5])
    for (const along of [-1, 0, 1])
      assert.ok(
        Math.abs(fixtureHeight(move(c.point, c.yaw, along, -depth))! - 0.12) <
          0.01,
      );
});
