import * as T from "three";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import { distance, mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import type { Network } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

export function practicePark(net: Network, traffic?: Traffic) {
  const park = new T.Group();
  // The city's ground is one inclined plane. Shear the whole static layer
  // together so boarding, pavements and shadows meet it exactly.
  const y = net.height([0, 0]);
  park.matrixAutoUpdate = false;
  park.matrix.set(
    1,
    0,
    0,
    0,
    net.height([1, 0]) - y,
    1,
    net.height([0, 1]) - y,
    y,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  );
  const boarding: Point[] = [];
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
      boarding.every((q) => distance(p, q) >= 3) &&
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
  // A clear boarding space behind the bus-stop sign.
  for (const sign of traffic?.signs ?? []) {
    if (sign.code !== "224" || sign.heading === null) continue;
    const yaw = (sign.heading * Math.PI) / 180;
    const p = move(mapPoint(sign), yaw, -5, 2.25);
    if (!open(p, 2.8)) continue;
    boarding.push(p);
    box(p, yaw, -0.02, 1.8, 0.28, 4.8, 0xbeb9ad);
  }

  // School loop: the footpath continues from the zebra to a small sports
  // court on the inside of the bend. All furniture stays off its clear strip.
  const school = net.crossings.find((c) => c.zebra && c.road.id === 7);
  if (school) {
    const { point, yaw, road } = school;
    const inside = (depth: number, along = 0) =>
      move(point, yaw, along, -depth);
    const start = roadWidth(road) / 2 + 2;
    const chalk = 0xeee9d9;
    box(inside((20 + start) / 2), yaw, -0.02, 20 - start, 0.28, 2.4, 0xbeb9ad);
    box(inside(27), yaw, -0.02, 14, 0.28, 24, 0xb57055);
    for (const z of [-11, 0, 11])
      box(inside(27, z), yaw, 0.13, 12, 0.02, 0.09, chalk);
    for (const side of [-1, 1]) {
      box(inside(27 + side * 6), yaw, 0.13, 0.09, 0.02, 22, chalk);
    }
  }

  // One lamp near each zebra. Do not populate entire streets with props.
  for (const { point, yaw, road, zebra } of net.crossings) {
    if (!zebra) continue;
    const p = move(point, yaw, -12, roadWidth(road) / 2 + 2.35);
    if (open(p, 2.1)) lamp(p, yaw);
  }
  // Three fixed landmarks, independent of total road length.
  const landmarks: Point[] = [
    [-295, 31],
    [144, 0],
    [30, -132],
  ];
  const trees = landmarks.filter((p) => open(p, 4.3));
  for (const p of trees) box(p, 0, 1.73, 0.3, 3.8, 0.3, 0x6a5241);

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
    new T.CircleGeometry(1, 8),
    new T.MeshBasicMaterial({ color: 0x84a573 }),
    trees.length,
  );
  const leaves = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 0),
    new T.MeshStandardMaterial({ flatShading: true }),
    trees.length,
  );
  for (const [i, tree] of trees.entries()) {
    const [x, z] = tree;
    const r = 2.25 + 0.42 * Math.sin(i * 12.94);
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
    leaves.setColorAt(i, new T.Color([0x56834b, 0x749551, 0x517750][i]!));
  }
  park.add(leaves, shade, fixtures);
  park.updateMatrixWorld(true);
  return park;
}
