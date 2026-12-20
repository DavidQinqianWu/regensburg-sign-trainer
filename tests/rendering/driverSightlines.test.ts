import assert from "node:assert/strict";
import test from "node:test";
import * as T from "three";
import { CAR_LENGTH } from "#core/config.ts";
import { driverCabin, driverFieldOfView } from "#web/rendering/driverView.ts";
import { lanesFor, laneWidth } from "#core/algorithms/roads/lanes.ts";
import { mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { practiceBridge } from "#web/models/scenery/practiceBridge.ts";
import { passage } from "#core/practice/practiceMap.ts";
import { practicePark } from "#web/models/scenery/practicePark.ts";
import { roadFixtures } from "#web/rendering/scene.ts";
import { net, traffic } from "../fixtures/cityDrive.ts";

// Use the actual 3D meshes offline. The untextured panels are conservative
// occluders, including the transparent corners of round signs.
const codes = new Set(traffic.signs.flatMap((s) => s.stack ?? [s.code!]));
const faces = (side: T.Side) =>
  new Map([...codes].map((c) => [c, new T.MeshBasicMaterial({ side })]));
const boards = faces(T.FrontSide);
const { city, lamps } = roadFixtures(net, traffic, boards, faces(T.BackSide));
const { cabin, place } = driverCabin();
const car = new T.Group();
const objects = [
  city,
  cabin,
  practicePark(net, traffic),
  practiceBridge(net, passage),
];
for (const o of objects) o.updateMatrixWorld(true);
const camera = new T.PerspectiveCamera();
const ray = new T.Raycaster();
function drive(p: Point, yaw: number) {
  car.position.set(p[0], net.height(p), p[1]);
  car.rotation.set(Math.atan(net.grade(p, yaw)), -yaw, 0, "YXZ");
  place(camera, car, 0, 0);
  camera.updateMatrixWorld();
  cabin.updateMatrixWorld();
}

function unobstructed(face: T.Mesh) {
  // Don't sample the dark arrow painted over the centre of a red lens.
  const y = face.geometry.type === "CircleGeometry" ? 0.13 : 0;
  const target = face.localToWorld(new T.Vector3(0, y, 0));
  ray.set(camera.position, target.sub(camera.position).normalize());
  return ray.intersectObjects(objects)[0]?.object === face;
}

// Canvas dimensions below the header. Reserve the upper corners for the
// instruction panel and minimap using the corresponding drive.css layouts.
const screens = [
  // width, height, task right/bottom, radar diameter/top
  [1440, 836, 324, 212, 166, 82],
  [1060, 640, 316, 212, 166, 82],
  [840, 800, 250, 156, 100, 65],
  [768, 600, 248, 156, 100, 65],
  [844, 348, 220, 120, 84, 42],
  [390, 800, 259, 156, 88, 92],
  [390, 744, 259, 156, 88, 92],
  [360, 680, 239, 156, 88, 92],
] as const;
function inView(
  face: T.Mesh,
  [w, h, right, bottom, diameter, top]: (typeof screens)[number],
) {
  camera.aspect = w / h;
  camera.fov = driverFieldOfView(camera.aspect);
  camera.updateProjectionMatrix();
  const box = new T.Box3().setFromObject(face);
  const radius = diameter / 2;
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        const q = new T.Vector3(x, y, z).project(camera);
        if (q.z < 0 || q.z > 1 || Math.abs(q.x) > 0.98 || Math.abs(q.y) > 0.98)
          return false;
        const u = ((q.x + 1) * w) / 2,
          v = ((1 - q.y) * h) / 2;
        if (u <= right && v <= bottom) return false;
        if (Math.hypot(u - (w * 0.978 - radius), v - (top + radius)) <= radius)
          return false;
      }
  return true;
}

test("the driver sees at least one complete signal for the chosen lane up to the stop line", () => {
  assert.equal(lamps.length, 5);
  const meshes = new Map<T.Material, T.Mesh>();
  city.traverse((o) => {
    if (o instanceof T.Mesh) meshes.set(o.material, o);
  });
  for (const lamp of lamps) {
    const c = net.controls.find((c) => c.node === lamp.node)!;
    const x = c.edge - laneWidth(c.road) * (c.lanes - lamp.lane - 0.5);
    const lights = lamp.bulbs.map((b) => meshes.get(b)!);
    assert.equal(lights.length, 6);
    for (const gap of [0, 0.5, 1, 2, 3, 4, 5, 6, 9, 12, 16, 24, 30]) {
      drive(move(c.point, c.yaw, -CAR_LENGTH / 2 - gap, x), c.yaw);
      const heads = [lights.slice(0, 3), lights.slice(3)].filter((head) =>
        head.every(unobstructed),
      );
      for (const screen of screens)
        assert.ok(
          heads.some((head) => head.every((o) => inView(o, screen))),
          c.node +
            " lane " +
            lamp.lane +
            " at " +
            gap +
            " m on " +
            screen.slice(0, 2),
        );
    }
  }
});

test("each direction-matched sign can be seen from its approaching motor lanes", () => {
  let tested = 0;
  for (const s of traffic.signs) {
    if (!s.match || !s.candidateWay) continue;
    const road = net.roads.find((r) => r.id === s.candidateWay)!;
    const yaw = T.MathUtils.degToRad(s.heading!);
    const pole = city.getObjectByName(s.id)!;
    for (const lane of lanesFor(road, s.match.reverse!)) {
      const panels = (s.stack ?? [s.code!]).map(
        (c) =>
          pole.children.find(
            (o) => o instanceof T.Mesh && o.material === boards.get(c),
          ) as T.Mesh,
      );
      let views = 0;
      for (const d of [8, 10, 12, 14, 16, 18]) {
        const p = move(mapPoint(s), yaw, -d, lane.offset - s.offset!);
        const at = net.nearest(p, road, yaw);
        if (at.gap > 0 || at.way !== road) continue;
        drive(p, yaw);
        if (
          panels.every(
            (o) =>
              unobstructed(o) && screens.every((screen) => inView(o, screen)),
          )
        )
          views++;
      }
      assert.ok(views >= 2, s.id + " lane " + lane.index);
      tested += panels.length;
    }
  }
  assert.ok(tested >= 85);
});

test("the no-entry face is visible before turning into the alley from either direction", () => {
  // There is deliberately no incoming driving edge for this sign.
  const sign = traffic.signs.find((s) => s.code === "267")!;
  const alley = net.roads.find((r) => r.id === sign.candidateWay)!;
  const mouth = alley.points.at(-1)!;
  const panel = city
    .getObjectByName(sign.id)!
    .children.find(
      (o) => o instanceof T.Mesh && o.material === boards.get("267"),
    ) as T.Mesh;
  const outer = net.roads.find((r) => r.id === 4)!;
  for (const yaw of [-Math.PI / 2, Math.PI / 2]) {
    for (const gap of [14, 18]) {
      drive(move(mouth, yaw, -gap, laneWidth(outer) / 2), yaw);
      assert.ok(unobstructed(panel) && screens.every((s) => inView(panel, s)));
    }
  }
});
