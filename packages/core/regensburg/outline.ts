import type { Point } from "../data/roads.ts";

// Plan geometry of building outlines. Rings are open and lie in the ground
// plane, x to the east and z to the south.

export const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function signedArea(ring: readonly Point[]) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  return sum / 2;
}
export function centroid(ring: readonly Point[]): Point {
  const [ox, oz] = ring[0]!;
  let x = 0,
    z = 0,
    sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az, bx, bz] = [ring[j]![0] - ox, ring[j]![1] - oz, ring[i]![0] - ox, ring[i]![1] - oz];
    const c = ax * bz - bx * az;
    sum += c;
    x += (ax + bx) * c;
    z += (az + bz) * c;
  }
  return sum ? [ox + x / sum / 3, oz + z / sum / 3] : [ox, oz];
}
export function inside(ring: readonly Point[], [x, z]: Point) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i]!, ring[j]!];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}
// Proper crossings only. Sides that merely touch are harmless here.
export function crossesItself(ring: readonly Point[]) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % n]!];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [c, d] = [ring[j]!, ring[(j + 1) % n]!];
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])) continue;
      const [p, q, r, s] = [cross(a, b, c), cross(a, b, d), cross(c, d, a), cross(c, d, b)];
      const e = 1e-4;
      if (((p > e && q < -e) || (p < -e && q > e)) && ((r > e && s < -e) || (r < -e && s > e))) return true;
    }
  }
  return false;
}
// Drops repeated points and those on a straight side. The interior is always
// on the left of a side afterwards, whichever way the outline was drawn.
export function tidy(ring: Point[], slack = 0.08) {
  const out = signedArea(ring) < 0 ? [...ring].reverse() : [...ring];
  for (let i = 0; i < out.length && out.length > 3; ) {
    const [a, b, c] = [out[(i + out.length - 1) % out.length]!, out[i]!, out[(i + 1) % out.length]!];
    const base = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const spike = base < 0.05 || Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05;
    if (spike || Math.abs(cross(a, b, c)) / base < slack) {
      out.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return out;
}
// A hole is joined to its outline by a cut, which visits two corners twice.
const same = (p: Point, q: Point) => p === q || (p[0] === q[0] && p[1] === q[1]);
export function triangulate(ring: readonly Point[]) {
  const left = ring.map((_, i) => i);
  const out: number[] = [];
  while (left.length > 3) {
    const n = left.length;
    let ear = -1,
      flattest = -Infinity;
    for (let i = 0; i < n; i++) {
      const [a, b, c] = [ring[left[(i + n - 1) % n]!]!, ring[left[i]!]!, ring[left[(i + 1) % n]!]!];
      const area = cross(a, b, c);
      if (area > flattest) [flattest, ear] = [area, ear < 0 ? -1 - i : ear];
      if (area < 1e-6) continue;
      const free = left.every((k) => {
        const p = ring[k]!;
        return same(p, a) || same(p, b) || same(p, c) || cross(a, b, p) < -1e-9 || cross(b, c, p) < -1e-9 || cross(c, a, p) < -1e-9;
      });
      if (free) {
        ear = i;
        break;
      }
    }
    if (ear < 0) ear = -1 - ear;
    out.push(left[(ear + n - 1) % n]!, left[ear]!, left[(ear + 1) % n]!);
    left.splice(ear, 1);
  }
  return [...out, ...left];
}
// The tightest box around the outline that is aligned with one of its sides.
export function boxAround(ring: readonly Point[]) {
  let best: { corners: Point[]; length: number; width: number } | undefined;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 0.5) continue;
    const [ux, uz] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of ring) {
      const u = (p[0] - a[0]) * ux + (p[1] - a[1]) * uz,
        v = (p[0] - a[0]) * -uz + (p[1] - a[1]) * ux;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
    const [l, w] = [u1 - u0, v1 - v0];
    if (best && l * w >= best.length * best.width) continue;
    const at = (u: number, v: number): Point => [a[0] + u * ux - v * uz, a[1] + u * uz + v * ux];
    const corners = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
    if (w > l) corners.push(corners.shift()!);
    best = { corners, length: Math.max(l, w), width: Math.min(l, w) };
  }
  return best;
}
export const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// The part of a polygon where the distance is positive. Corners may carry
// more than their position, so the caller says how to mix two of them.
export function keep<A>(shape: readonly A[], distance: (a: A) => number, between: (a: A, b: A, t: number) => A) {
  const out: A[] = [];
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length]!;
    const [d, e] = [distance(a), distance(b)];
    if (d >= 0) out.push(a);
    if (d >= 0 !== e >= 0) out.push(between(a, b, d / (d - e)));
  });
  return out.length > 2 ? out : [];
}
// Points spread over the inside, to compare how far two outlines overlap.
export function spread(ring: readonly Point[], per = 6) {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, z] of ring) [x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)];
  const out: Point[] = [];
  for (let i = 0.5; i < per; i++)
    for (let j = 0.5; j < per; j++) {
      const p: Point = [x0 + ((x1 - x0) * i) / per, z0 + ((z1 - z0) * j) / per];
      if (inside(ring, p)) out.push(p);
    }
  return out.length ? out : [centroid(ring)];
}

// Moves every side outwards by its own distance and keeps the corners sharp.
export function offset(ring: readonly Point[], by: (side: number) => number) {
  const n = ring.length;
  const sides = ring.map((p, i) => {
    const q = ring[(i + 1) % n]!;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return { x: (q[1] - p[1]) / d, z: -(q[0] - p[0]) / d, by: by(i) };
  });
  return ring.map((p, i): Point => {
    const [r, s] = [sides[(i + n - 1) % n]!, sides[i]!];
    const turn = r.x * s.z - r.z * s.x;
    const most = Math.max(r.by, s.by);
    let [x, z] = [(r.x * r.by + s.x * s.by) / 2, (r.z * r.by + s.z * s.by) / 2];
    if (Math.abs(turn) > 0.2) [x, z] = [(r.by * s.z - s.by * r.z) / turn, (s.by * r.x - r.by * s.x) / turn];
    else if (r.x * s.x + r.z * s.z < 0) [x, z] = [0, 0];
    const far = Math.hypot(x, z);
    const short = far > most * 2 ? (most * 2) / far : 1;
    return [p[0] + x * short, p[1] + z * short];
  });
}
