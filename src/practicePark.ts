import * as T from "three";
import { roadWidth } from "./lanes.ts";
import { distance, mapPoint, move, type Network, type Point } from "./roads.ts";
import type { Traffic } from "./traffic.ts";

// Measure along each street, not along its individual mesh segments. Neither
// a control node nor the short chords on a bend should restart the spacing.
export function practicePark(net: Network, traffic?: Traffic) {
  const park = new T.Group();
  const trees: Point[] = [];
  const furniture: { matrix: T.Matrix4; color: number }[] = [];
  const pose = new T.Object3D();
  const signs = [
    ...(traffic?.signs ?? []),
    ...(traffic?.observations ?? []),
    ...(traffic?.lamps ?? []),
  ].map(mapPoint);
  function open(p: Point, gap: number) {
    return (
      net.nearest(p).gap >= gap &&
      net.junctions.every((q) => distance(p, q) >= 16) &&
      net.crossings.every((c) => distance(p, c.point) >= 10) &&
      signs.every((q) => distance(p, q) >= 5)
    );
  }
  function box(
    [x, z]: Point,
    yaw: number,
    y: number,
    width: number,
    height: number,
    depth: number,
    color: number,
  ) {
    pose.position.set(x, y, z);
    pose.rotation.set(0, -yaw, 0);
    pose.scale.set(width, height, depth);
    pose.updateMatrix();
    furniture.push({ matrix: pose.matrix.clone(), color });
  }
  function lamp(p: Point, yaw: number) {
    // Slim grey cantilever, with only the head reaching over the kerb.
    const steel = 0x64727a;
    box(p, yaw, 3.91, 0.13, 8.16, 0.13, steel);
    box(p, yaw, 0.18, 0.19, 0.7, 0.19, steel);
    box(move(p, yaw, 0, -0.97), yaw, 7.94, 1.94, 0.09, 0.09, steel);
    const head = move(p, yaw, 0, -2.36);
    box(head, yaw, 7.94, 0.92, 0.13, 0.36, 0x39464d);
    box(head, yaw, 7.86, 0.8, 0.04, 0.31, 0xeeeeda);
  }
  function reflector(p: Point, yaw: number) {
    // A tall stripe faces approaching traffic on the right, two spots on
    // the opposite face. No illuminated material or extra light source.
    box(p, yaw, 0.46, 0.15, 1.25, 0.09, 0xf2f1e8);
    box(p, yaw, 0.84, 0.16, 0.29, 0.1, 0x161b22);
    box(move(p, yaw, -0.054), yaw, 0.84, 0.06, 0.18, 0.012, 0xfffee6);
    for (const y of [0.78, 0.9])
      box(move(p, yaw, 0.054), yaw, y, 0.056, 0.056, 0.012, 0xfffee6);
  }

  for (const road of net.roads) {
    if (road.roundabout) continue;
    const edge = roadWidth(road) / 2;
    let station = 0;
    for (const s of net.segments) {
      if (s.road !== road) continue;
      const end = station + s.length;
      for (let n = Math.ceil(station / 6); n * 6 < end; n++) {
        const at = n * 6 - station;
        for (const side of [-1, 1]) {
          const point = (offset: number) =>
            move(s.a, s.yaw, at, side * (edge + offset));
          const yaw = s.yaw + (side < 0 ? Math.PI : 0);
          if (n % 2 === 1) {
            const p = point(4.6);
            if (open(p, 4.3)) trees.push(p);
          } else if (n % 6 === 2 && side === 1) {
            const p = point(2.3);
            if (open(p, 2.1)) lamp(p, yaw);
          } else if (n % 6 === 4) {
            const p = point(2.25);
            if (open(p, 2.05)) reflector(p, yaw);
          }
        }
      }
      station = end;
    }
  }

  // A sparse second row breaks the horizon beyond the perimeter road.
  for (let i = -8; i <= 8; i++)
    for (let j = -8; j <= 8; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) < 7) continue;
      const p: Point = [
        i * 20 + 2.5 * Math.sin(i + 3 * j),
        j * 20 + 3 * Math.sin(j + 5 * i),
      ];
      if (open(p, 10)) trees.push(p);
    }

  const fixtures = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshStandardMaterial(),
    furniture.length,
  );
  for (const [i, part] of furniture.entries()) {
    fixtures.setMatrixAt(i, part.matrix);
    fixtures.setColorAt(i, new T.Color(part.color));
  }
  const shade = new T.InstancedMesh(
    new T.CircleGeometry(1, 16),
    new T.MeshBasicMaterial({ color: 0x84a573 }),
    trees.length,
  );
  const trunks = new T.InstancedMesh(
    new T.CylinderGeometry(0.13, 0.2, 3.8, 7),
    new T.MeshStandardMaterial({ color: 0x6a5241 }),
    trees.length,
  );
  const leaves = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 1),
    new T.MeshStandardMaterial({ flatShading: true }),
    trees.length,
  );
  for (const [i, [x, z]] of trees.entries()) {
    const r = 2.25 + 0.42 * Math.sin(i * 12.94);
    pose.position.set(x, 1.73, z);
    pose.rotation.set(0, 0, 0);
    pose.scale.setScalar(1);
    pose.updateMatrix();
    trunks.setMatrixAt(i, pose.matrix);
    pose.position.set(x, 2.85 + r, z);
    pose.scale.set(r, 1.19 * r, r);
    pose.rotation.y = i * 3;
    pose.updateMatrix();
    leaves.setMatrixAt(i, pose.matrix);
    pose.position.set(x + 0.65, -0.15, z - 0.44);
    pose.rotation.set(-Math.PI / 2, 0, 0);
    pose.scale.set(1.05 * r, 0.93 * r, 1);
    pose.updateMatrix();
    shade.setMatrixAt(i, pose.matrix);
    leaves.setColorAt(
      i,
      new T.Color([0x56834b, 0x749551, 0x517750, 0x889648, 0x60874b][i % 5]!),
    );
  }
  park.add(trunks, leaves, shade, fixtures);
  return park;
}
