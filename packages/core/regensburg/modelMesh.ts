import type { Point } from "../data/roads.ts";
import type { Model } from "./lod2.ts";
import { keep, offset, signedArea } from "./outline.ts";
import type { Xyz } from "./shell.ts";

// Geometry of measured buildings: how to read their walls and roof planes,
// and how to cut them where a drawn road runs through.

const plan = ([x, , z]: Xyz): Point => [x, z];
const between = (a: Xyz, b: Xyz, t: number): Xyz => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Keeps the side where the distance is positive and closes the cut with new
// walls under the edge of the roof.
export function splitModel(model: Model, distance: (p: Point) => number): Model {
  const d = (p: Xyz) => distance([p[0], p[2]]);
  const cut = (face: Xyz[]) => (face.every((p) => d(p) >= 0) ? face : keep(face, d, between));
  const walls = model.walls.map(cut).filter((f) => f.length);
  const roofs = model.roofs.map(cut).filter((f) => f.length && Math.abs(signedArea(f.map(plan))) > 0.05);
  roofs.forEach((face, i) => {
    if (face === model.roofs[i] || model.roofs.includes(face)) return;
    const turned = signedArea(face.map(plan)) < 0;
    face.forEach((p, k) => {
      const q = face[(k + 1) % face.length]!;
      if (Math.abs(d(p)) > 0.01 || Math.abs(d(q)) > 0.01 || Math.hypot(p[0] - q[0], p[2] - q[2]) < 0.05) return;
      const [a, b] = turned ? [q, p] : [p, q];
      walls.push([a, b, [b[0], 0, b[2]], [a[0], 0, a[2]]]);
    });
  });
  return { walls, roofs };
}

// A wall as metres along it and height, from left to right with the inside of
// the building on the left. `within` tells whether a point is inside.
export type WallShape = { p: Point; q: Point; length: number; corners: [number, number][]; low: number; top: number };
export function wallPlan(face: Xyz[], within: (p: Point) => boolean): WallShape | undefined {
  let [a, b, length] = [face[0]!, face[0]!, 0];
  for (const p of face)
    for (const q of face) {
      const d = Math.hypot(q[0] - p[0], q[2] - p[2]);
      if (d > length + 1e-6) [a, b, length] = [p, q, d];
    }
  if (length < 0.05) return;
  const m: Point = [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
  const side: Point = [((b[2] - a[2]) / length) * 0.25, (-(b[0] - a[0]) / length) * 0.25];
  const [right, left] = [within([m[0] + side[0], m[1] + side[1]]), within([m[0] - side[0], m[1] - side[1]])];
  // Seen from outside, corners run anticlockwise. That decides where the
  // roofs do not, such as between two parts of a building.
  let turn = right && !left;
  if (right === left) {
    let up = 0;
    face.forEach((p, i) => {
      const q = face[(i + 1) % face.length]!;
      const [s, t] = [p, q].map((c) => (c[0] - a[0]) * (b[0] - a[0]) + (c[2] - a[2]) * (b[2] - a[2])) as [number, number];
      up += s * (q[1] - a[1]) - t * (p[1] - a[1]);
    });
    turn = up > 0;
  }
  if (turn) [a, b] = [b, a];
  const [ux, uz] = [(b[0] - a[0]) / length, (b[2] - a[2]) / length];
  const corners = face.map((c): [number, number] => [(c[0] - a[0]) * ux + (c[2] - a[2]) * uz, c[1]]);
  const heights = corners.map((c) => c[1]);
  return { p: plan(a), q: plan(b), length, corners, low: Math.min(...heights), top: Math.max(...heights) };
}
// Height of a wall at its two ends, which is where the eaves are.
export function ends({ corners, length }: WallShape) {
  const at = (s: number) => Math.max(...corners.filter((c) => Math.abs(c[0] - s) < 0.12).map((c) => c[1]));
  return Math.min(at(0), at(length));
}

// `rise` is the height gained per metre east and south.
export type RoofPlane = { corners: Xyz[]; ring: Point[]; normal: Xyz; rise: Point; slope: number; at: (p: Point) => number };
export function roofPlane(face: Xyz[]): RoofPlane | undefined {
  const turned = signedArea(face.map(plan)) < 0;
  const corners = turned ? [...face].reverse() : face;
  const ring = corners.map(plan);
  let [nx, ny, nz] = [0, 0, 0];
  const o = corners[0]!;
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length]!;
    const [ax, ay, az, bx, by, bz] = [p[0] - o[0], p[1] - o[1], p[2] - o[2], q[0] - o[0], q[1] - o[1], q[2] - o[2]];
    nx += ay * bz - az * by;
    ny += az * bx - ax * bz;
    nz += ax * by - ay * bx;
  });
  const size = Math.hypot(nx, ny, nz) * Math.sign(ny || 1);
  // Upright slivers belong to no roof.
  if (Math.abs(ny) < 0.05 || Math.abs(ny / size) < 0.08) return;
  const normal: Xyz = [nx / size, ny / size, nz / size];
  const rise: Point = [-nx / ny, -nz / ny];
  const mean = corners.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((v) => v / corners.length) as unknown as Xyz;
  return { corners, ring, normal, rise, slope: Math.hypot(...rise), at: ([x, z]) => mean[1] + (x - mean[0]) * rise[0] + (z - mean[2]) * rise[1] };
}

// One edge along the bottom of a roof. `run` is how far the roof reaches in
// from there, seen from above.
export type Eave = { a: Point; b: Point; y: number; slope: number; run: number; within: (p: Point) => boolean };

// The model ends at the walls. Real roofs reach a little further, except
// where the next house or another roof begins.
export function eavesOf(roof: RoofPlane, open: (p: Point, height: number) => boolean, reach: { eaves: number; verge: number }) {
  const { ring, rise, slope, at } = roof;
  const kinds = ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < 0.05) return "none";
    const [ox, oz] = [(q[1] - p[1]) / d, -(q[0] - p[0]) / d];
    const m: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    if (!open([m[0] + ox * 0.3, m[1] + oz * 0.3], at(m))) return "none";
    return (ox * rise[0] + oz * rise[1]) / (slope || 1) < -0.8 ? "eaves" : "verge";
  });
  const wide = offset(ring, (i) => (kinds[i] === "none" ? 0 : reach[kinds[i] as "eaves" | "verge"]));
  return { kinds, wide };
}
