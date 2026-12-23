import type { Point } from "../data/roads.ts";
import { baysPerRow, facadeRows, panels, plain, rowEnds, type Facade, type Panel, type Row } from "./facade.ts";
import { inside, keep, mix, signedArea, triangulate } from "./outline.ts";
import type { PhotoArea } from "./fronts.ts";
import { linear, shade, type Colour, type Writer, type Xyz } from "./shell.ts";

// Everything that is drawn on a house: walls with their windows, roof planes,
// balconies, awnings, dormers. Heights are metres in the trainer.

// A corner of a wall: metres along it, and height.
type Corner = readonly [along: number, height: number];
export type WallPlan = {
  p: Point;
  q: Point;
  shape?: Corner[]; // Where the wall is no plain rectangle.
  low: number; // Where the wall leaves the earth.
  floor: number;
  // Upper ends of the storeys, and the rows of the texture they show.
  storeys: { top: number; row: Row }[];
  facade: Facade;
  coat: Colour;
  upper?: Colour; // Above the ground floor.
  base: Colour;
  dice: () => number;
};
const white = linear(0xf4f3ee),
  zinc = linear(0x9aa0a2),
  dark = linear(0x4a4e52);
const awnings = [0x9c2f2b, 0x2f5a46, 0x31517a, 0xd8c7a0, 0x8a6f4e].map(linear);

export function createDetails(walls: Writer, roofs: Writer, photos: Writer) {
  // Faces are convex. Three.js draws the counter-clockwise side.
  function face(to: Writer, points: readonly Xyz[], [nx, ny, nz]: Xyz, uv: (p: Xyz, i: number) => Point, colour: Colour) {
    const n = to.vertices;
    const [a, b, c] = points as [Xyz, Xyz, Xyz];
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const ahead = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz > 0;
    points.forEach((p, i) => to.vertex(p[0], p[1], p[2], nx, ny, nz, ...uv(p, i), colour));
    for (let k = 2; k < points.length; k++) to.triangle(n, n + (ahead ? k - 1 : k), n + (ahead ? k : k - 1));
  }
  // An upright rectangle from p to q along an outline as tidy() leaves it.
  function wall(p: Point, q: Point, y0: number, y1: number, row: Row, start: number, bays: number, below: Colour, above: Colour) {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < 0.01 || y1 - y0 < 0.01) return;
    const [v0, v1] = rowEnds[row];
    const u0 = start / baysPerRow,
      u1 = (start + bays) / baysPerRow,
      nx = (q[1] - p[1]) / d,
      nz = -(q[0] - p[0]) / d,
      n = walls.vertices;
    walls.vertex(p[0], y0, p[1], nx, 0, nz, u0, v0, below);
    walls.vertex(q[0], y0, q[1], nx, 0, nz, u1, v0, below);
    walls.vertex(q[0], y1, q[1], nx, 0, nz, u1, v1, above);
    walls.vertex(p[0], y1, p[1], nx, 0, nz, u0, v1, above);
    walls.triangle(n, n + 2, n + 1);
    walls.triangle(n, n + 3, n + 2);
  }
  const panel = (p: Point, q: Point, y0: number, y1: number, name: Panel, colour: Colour, times = 1) => {
    // A little inside the picture, so that its neighbours do not show.
    const d = 0.02;
    const [m, n] = [p, q];
    for (let k = 0; k < times; k++) wall(mix(m, n, k / times), mix(m, n, (k + 1) / times), y0, y1, "panel", panels[name] + d, 1 - 2 * d, colour, colour);
  };
  function lid(shape: readonly Point[], y: number, to: Writer, colour: Colour) {
    const n = to.vertices;
    for (const [x, z] of shape) to.vertex(x, y, z, 0, 1, 0, ...(to === roofs ? ([x / 2, z / 2] as const) : plain), colour);
    const t = triangulate(shape);
    for (let k = 0; k < t.length; k += 3) to.triangle(n + t[k]!, n + t[k + 2]!, n + t[k + 1]!);
  }
  // Something that sticks out of a wall all along: a cornice, a gutter, a
  // plinth. `depth` metres in front, with those sides that can be seen.
  function ledge(p: Point, q: Point, y0: number, y1: number, depth: number, colour: Colour, sides: "both" | "below" | "above" | "none" = "both") {
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < 0.05) return;
    const [nx, nz] = [(q[1] - p[1]) / d, -(q[0] - p[0]) / d];
    const out = ([x, z]: Point, by: number): Point => [x + nx * by, z + nz * by];
    const [a, b] = [out(p, depth), out(q, depth)];
    wall(a, b, y0, y1, "blank", 0, 0, colour, colour);
    if (sides === "both" || sides === "below") face(walls, [[p[0], y0, p[1]], [q[0], y0, q[1]], [b[0], y0, b[1]], [a[0], y0, a[1]]], [0, -1, 0], () => plain, shade(colour, 0.8));
    if (sides === "both" || sides === "above") face(walls, [[p[0], y1, p[1]], [q[0], y1, q[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [0, 1, 0], () => plain, colour);
  }

  // One wall with all its storeys. Windows that would be cut by a gable or by
  // the roof of a lower wing are left out.
  function facadeWall(plan: WallPlan) {
    const { p, q, shape, low, floor, storeys, facade, base, dice } = plan;
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [ux, uz] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
    const at = (s: number): Point => [p[0] + ux * s, p[1] + uz * s];
    const count = facade.bay ? Math.max(1, Math.round(length / facade.bay)) : 1;
    const wide = length / count;
    const start = Math.floor(dice() * baysPerRow);
    // One entrance, away from the corners of a long front.
    const door = facade.door && count > 1 ? Math.floor(count * (0.25 + dice() * 0.5)) : -1;
    const lowest = shape ? Math.min(...shape.map((c) => c[1])) : -Infinity;
    const highest = shape ? Math.max(...shape.map((c) => c[1])) : storeys.at(-1)!.top;
    let y = low;
    if (lowest < floor) piece(0, length, low, floor, "blank", 0, 0, base, base);
    y = floor;
    storeys.forEach(({ top, row }, n) => {
      const [y0, y1] = [y, top];
      y = top;
      const coat = n && plan.upper ? plan.upper : plan.coat;
      if (y1 - y0 < 0.02 || y1 <= lowest || y0 >= highest) return;
      // Splashed by the rain near the ground, but not up in a gable.
      const soiled = n || low === floor ? coat : shade(coat, 0.84);
      const rowOf = (k: number): Row => {
        const r = n === 0 && k === door ? "door" : row;
        if (r === "blank" || !facade.bay) return "blank";
        return !shape || fits(shape, (k + facadeRows[r].window[0]) * wide, (k + facadeRows[r].window[1]) * wide, y0 + (y1 - y0) * facadeRows[r].window[2], y0 + (y1 - y0) * facadeRows[r].window[3]) ? r : "blank";
      };
      // Neighbouring bays of the same kind are one piece.
      let from = 0,
        now = rowOf(0);
      for (let k = 1; k <= count; k++) {
        const next = k < count ? rowOf(k) : undefined;
        if (next === now) continue;
        // Blinds differ from floor to floor, but balconies stand in a column.
        const first = now === "door" ? (start % 4) + (facade.upper === "old" || facade.upper === "grand" ? 4 : 0) : row === "flats" ? from + (n % 2) * 4 : start + from + n * 3;
        piece(from * wide, k * wide, y0, y1, now, first % baysPerRow, now === "blank" ? 0 : k - from, soiled, coat);
        [from, now] = [k, next!];
      }
    });
    return { count, wide, door, at };

    function piece(s0: number, s1: number, y0: number, y1: number, row: Row, first: number, bays: number, below: Colour, above: Colour) {
      if (!shape) return wall(at(s0), at(s1), y0, y1, row, first, bays, below, above);
      let cut: Corner[] = shape;
      const between = (a: Corner, b: Corner, t: number): Corner => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (const distance of [(c: Corner) => c[1] - y0, (c: Corner) => y1 - c[1], (c: Corner) => c[0] - s0, (c: Corner) => s1 - c[0]]) if (cut.some((c) => distance(c) < -1e-6)) cut = keep(cut, distance, between);
      const [v0, v1] = rowEnds[row];
      const up = (h: number) => (h - y0) / (y1 - y0);
      const uv = ([s, h]: Corner): Point => [bays ? (first + ((s - s0) / (s1 - s0)) * bays) / baysPerRow : plain[0], v0 + (v1 - v0) * up(h)];
      const colour = ([, h]: Corner) => (below === above ? above : ([0, 1, 2].map((k) => below[k]! + (above[k]! - below[k]!) * up(h)) as unknown as Colour));
      cutout(walls, cut, at, [uz, 0, -ux], uv, colour);
    }
  }
  // An upright face of any outline, given as metres along the wall and height.
  function cutout(to: Writer, outline: Corner[], at: (s: number) => Point, normal: Xyz, uv: (c: Corner) => Point, colour: (c: Corner) => Colour) {
    if (outline.length < 3) return;
    const flat = outline.map((c): Point => [c[0], c[1]]);
    const area = signedArea(flat);
    if (Math.abs(area) < 0.004) return;
    if (area < 0) flat.reverse();
    const n = to.vertices;
    for (const c of flat) {
      const [x, z] = at(c[0]);
      to.vertex(x, c[1], z, ...normal, ...uv(c), colour(c));
    }
    const t = triangulate(flat);
    for (let k = 0; k < t.length; k += 3) to.triangle(n + t[k]!, n + t[k + 2]!, n + t[k + 1]!);
  }
  // A wall that shows its own street photo. What the photo leaves out, such as
  // the part in the earth, is painted.
  function photoWall({ p, q, shape, low, floor, storeys, coat, base }: WallPlan, { u, v, y }: PhotoArea) {
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const [ux, uz] = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
    const at = (s: number): Point => [p[0] + ux * s, p[1] + uz * s];
    const top = storeys.at(-1)!.top;
    const whole: Corner[] = shape ?? [[0, low], [length, low], [length, top], [0, top]];
    const [y0, y1] = [floor + y[0], floor + y[1]];
    const between = (a: Corner, b: Corner, t: number): Corner => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const part = (from: number, to: number) => keep(keep(whole, (c) => c[1] - from, between), (c) => to - c[1], between);
    const normal: Xyz = [uz, 0, -ux];
    // Heights in the photo and in the model may differ by a hand's breadth.
    const uv = ([s, h]: Corner): Point => [u[0] + ((u[1] - u[0]) * s) / length, v[0] + (v[1] - v[0]) * Math.min(1, Math.max(0, (h - y0) / (y1 - y0)))];
    const reach = Math.max(...whole.map((c) => c[1])) - y1 < 0.4 ? Infinity : y1;
    cutout(photos, part(y0, reach), at, normal, uv, () => coat);
    if (low < y0) cutout(walls, part(-Infinity, y0), at, normal, () => plain, ([, h]) => (h < floor + 0.05 ? base : coat));
    if (reach < Infinity) cutout(walls, part(reach, Infinity), at, normal, () => plain, () => coat);
  }
  function fits(shape: Corner[], s0: number, s1: number, y0: number, y1: number) {
    const ring = shape.map((c): Point => [c[0], c[1]]);
    const e = 0.02;
    return [[s0 + e, y0 + e], [s1 - e, y0 + e], [s1 - e, y1 - e], [s0 + e, y1 - e], [(s0 + s1) / 2, y1 - e], [(s0 + s1) / 2, y0 + e]].every((c) => inside(ring, c as unknown as Point));
  }

  // A sloping face. Its tiles run up from the edge a-b, in metres. Returns
  // how steep it is.
  function slab(points: readonly Xyz[], a: Point, b: Point, colour: Colour) {
    let normal: Xyz | undefined;
    for (let k = 2; k < points.length && !normal; k++) {
      const [p, q, r] = [points[0]!, points[k - 1]!, points[k]!];
      const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
      const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      const size = Math.hypot(nx, ny, nz) * Math.sign(ny || 1);
      if (Math.abs(size) > 1e-3) normal = [nx / size, ny / size, nz / size];
    }
    if (!normal) return;
    face(roofs, points, normal, tilesFrom(a, b, normal), colour);
  }
  // A flat roof, which may still lean a little.
  function flat(points: readonly Xyz[], normal: Xyz, colour: Colour) {
    const n = walls.vertices;
    for (const p of points) walls.vertex(p[0], p[1], p[2], ...normal, ...plain, colour);
    const t = triangulate(points.map(([x, , z]): Point => [x, z]));
    for (let k = 0; k < t.length; k += 3) walls.triangle(n + t[k]!, n + t[k + 2]!, n + t[k + 1]!);
  }
  // A roof plane of any outline.
  function plane(points: readonly Xyz[], normal: Xyz, a: Point, b: Point, colour: Colour) {
    const uv = tilesFrom(a, b, normal);
    const n = roofs.vertices;
    for (const p of points) roofs.vertex(p[0], p[1], p[2], ...normal, ...uv(p), colour);
    const t = triangulate(points.map(([x, , z]): Point => [x, z]));
    for (let k = 0; k < t.length; k += 3) roofs.triangle(n + t[k]!, n + t[k + 2]!, n + t[k + 1]!);
  }
  function tilesFrom(a: Point, b: Point, normal: Xyz) {
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [ux, uz] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    const steep = 1 / Math.max(0.2, normal[1]);
    return ([x, , z]: Xyz): Point => [((x - a[0]) * ux + (z - a[1]) * uz) / 2, (((x - a[0]) * -uz + (z - a[1]) * ux) * steep) / 2];
  }

  // Balconies in columns, two bays wide, on every floor but the lowest.
  function balconies(plan: WallPlan, { count, wide, at }: { count: number; wide: number; at: (s: number) => Point }, clear: (p: Point) => boolean, always = false) {
    const { p, q, floor, storeys, dice, coat } = plan;
    const length = count * wide;
    const [nx, nz] = [(q[1] - p[1]) / length, -(q[0] - p[0]) / length];
    const look = (["slats", "boards", "frosted", "sheet"] as const)[Math.floor(dice() * 4)]!;
    const colour = look === "frosted" ? white : [white, coat, zinc, linear(0x8a6a4c)][Math.floor(dice() * 4)]!;
    const depth = 1.15 + dice() * 0.25;
    const out = (s: number, by: number): Point => [at(s)[0] + nx * by, at(s)[1] + nz * by];
    for (let k = 1; k + 1 < count; k += 4) {
      const [s0, s1] = [(k + 0.12) * wide, (k + 1.88) * wide];
      if (![out(s0, depth), out(s1, depth), out((s0 + s1) / 2, depth)].every(clear)) continue;
      storeys.forEach(({ row }, n) => {
        const y = n ? storeys[n - 1]!.top : floor;
        if (!n || (row !== "flats" && (!always || row === "blank"))) return;
        const [a, b, c, d] = [out(s0, 0), out(s1, 0), out(s1, depth), out(s0, depth)];
        ledge(at(s0), at(s1), y - 0.16, y + 0.02, depth, white);
        wall(a, d, y - 0.16, y + 0.02, "blank", 0, 0, white, white);
        wall(c, b, y - 0.16, y + 0.02, "blank", 0, 0, white, white);
        for (const [e, f, times] of [[a, d, 1], [d, c, 3], [c, b, 1]] as const) {
          panel(e, f, y + 0.02, y + 1.02, look, colour, times);
          // The inner side shows between the railings.
          panel(f, e, y + 0.02, y + 1.02, look, shade(colour, 0.8), times);
        }
      });
    }
  }
  // A canopy of cloth above the shop windows.
  function awning(plan: WallPlan, { count, wide, at }: { count: number; wide: number; at: (s: number) => Point }, clear: (p: Point) => boolean) {
    const { p, q, floor, storeys, dice } = plan;
    const length = count * wide;
    const [nx, nz] = [(q[1] - p[1]) / length, -(q[0] - p[0]) / length];
    const top = floor + Math.min(3, (storeys[0]!.top - floor) * 0.86),
      drop = 0.45,
      depth = 1.1;
    const colour = awnings[Math.floor(dice() * awnings.length)]!;
    const name = dice() < 0.5 ? "stripes" : "sheet";
    const first = Math.floor(dice() * 2);
    for (let k = first; k + 1 <= count; k += 2 + Math.floor(dice() * 2)) {
      const [s0, s1] = [(k + 0.06) * wide, (Math.min(count, k + 2) - 0.06) * wide];
      const out = (s: number, by: number): Point => [at(s)[0] + nx * by, at(s)[1] + nz * by];
      const [a, b, c, d] = [out(s0, 0.02), out(s1, 0.02), out(s1, depth), out(s0, depth)];
      if (![c, d].every(clear)) continue;
      const up = depth / Math.hypot(depth, drop),
        away = drop / Math.hypot(depth, drop);
      const cloth: Xyz[] = [[a[0], top, a[1]], [b[0], top, b[1]], [c[0], top - drop, c[1]], [d[0], top - drop, d[1]]];
      const [v0, v1] = rowEnds.panel;
      const uv = (_: Xyz, i: number): Point => [(panels[name] + (i === 0 || i === 3 ? 0.02 : 0.98)) / baysPerRow, i < 2 ? v1 : v0];
      face(walls, cloth, [nx * away, up, nz * away], uv, colour);
      face(walls, cloth, [-nx * away, -up, -nz * away], uv, shade(colour, 0.6));
      panel(d, c, top - drop - 0.2, top - drop, name, colour);
      panel(c, d, top - drop - 0.2, top - drop, name, shade(colour, 0.7));
    }
  }

  // A small house on the roof with one window. `m` is the foot of its front,
  // on the roof at height y, and `u` the direction of the eaves.
  function dormer(m: Point, [ux, uz]: Point, y: number, slope: number, gabled: boolean, old: boolean, coat: Colour, cover: Colour) {
    // Wide enough for the window without squeezing it.
    const row = old ? "old" : "modern",
      half = old ? 0.52 : 0.72,
      high = 1.45;
    const [ix, iz] = [-uz, ux]; // Up the roof.
    const at = (s: number, up: number): Point => [m[0] + ux * s + ix * up, m[1] + uz * s + iz * up];
    const reach = high / slope;
    const [a, b] = [at(-half, 0), at(half, 0)];
    const w = facadeRows[row].window;
    const [v0, v1] = rowEnds[row];
    const [u0, u1] = [(3 + w[0] - 0.02) / baysPerRow, (3 + w[1] + 0.02) / baysPerRow];
    const low = v0 + (v1 - v0) * (w[2] - 0.03),
      top = v0 + (v1 - v0) * Math.min(1, w[3] + 0.02);
    face(walls, [[a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + high, b[1]], [a[0], y + high, a[1]]], [uz, 0, -ux], (_, i) => [i === 0 || i === 3 ? u0 : u1, i < 2 ? low : top], coat);
    for (const side of [-1, 1]) {
      const [c, d] = [at(side * half, 0), at(side * half, reach)];
      face(walls, [[c[0], y, c[1]], [c[0], y + high, c[1]], [d[0], y + high, d[1]]], [ux * side, 0, uz * side], () => plain, shade(coat, 0.9));
    }
    const over = 0.14;
    if (gabled) {
      const peak = half * 0.86;
      const [f, back] = [at(0, -over), at(0, reach + peak / slope)];
      face(walls, [[a[0], y + high, a[1]], [b[0], y + high, b[1]], [at(0, 0)[0], y + high + peak, at(0, 0)[1]]], [uz, 0, -ux], () => plain, coat);
      for (const side of [-1, 1]) {
        const [c, d] = [at(side * (half + over), -over), at(side * (half + over), reach)];
        const e = y + high - (over * peak) / half;
        slab([[c[0], e, c[1]], [f[0], y + high + peak, f[1]], [back[0], y + high + peak, back[1]], [d[0], e, d[1]]], c, d, cover);
      }
    } else {
      // A lean-to roof, flatter than the main one.
      const flat = slope * 0.35;
      const back = high / (slope - flat);
      const [c, d, e, f] = [at(-half - over, -over), at(half + over, -over), at(half + over, back), at(-half - over, back)];
      const [h, k] = [y + high + 0.03, y + high + 0.03 + flat * back];
      slab([[c[0], h, c[1]], [d[0], h, d[1]], [e[0], k, e[1]], [f[0], k, f[1]]], c, d, cover);
      face(walls, [[c[0], h - 0.14, c[1]], [d[0], h - 0.14, d[1]], [d[0], h, d[1]], [c[0], h, c[1]]], [uz, 0, -ux], () => plain, white);
    }
  }
  // Skylights and solar panels lie on the tiles.
  function onRoof(m: Point, [ux, uz]: Point, y: number, slope: number, width: number, height: number, name: Panel, colour: Colour) {
    const steep = Math.hypot(1, slope);
    const up = height / steep / 2;
    const normal: Xyz = [(uz * slope) / steep, 1 / steep, (-ux * slope) / steep];
    const lift = 0.07;
    const at = (s: number, t: number): Xyz => [m[0] + (ux * s * width) / 2 - uz * t * up + normal[0] * lift, y + t * up * slope + normal[1] * lift, m[1] + (uz * s * width) / 2 + ux * t * up + normal[2] * lift];
    const [v0, v1] = rowEnds.panel;
    face(walls, [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], normal, (_, i) => [(panels[name] + (i === 0 || i === 3 ? 0.02 : 0.98)) / baysPerRow, i < 2 ? v0 : v1], colour);
  }
  // An upright box around m, aligned with the direction.
  function block(m: Point, [dx, dz]: Point, long: number, wide: number, y0: number, y1: number, row: Row, floors: number, colour: Colour) {
    const d = Math.hypot(dx, dz) || 1;
    const at = (u: number, v: number): Point => [m[0] + (dx * u * long - dz * v * wide) / d, m[1] + (dz * u * long + dx * v * wide) / d];
    const shape = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    shape.forEach((p, i) => {
      const q = shape[(i + 1) % 4]!;
      const bays = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8));
      if (!floors) wall(p, q, y0, y1, row, 0, 0, colour, colour);
      for (let n = 0; n < floors; n++) wall(p, q, y0 + ((y1 - y0) * n) / floors, y0 + ((y1 - y0) * (n + 1)) / floors, n === floors - 1 ? row : "blank", 0, bays, colour, colour);
    });
    if (!floors) lid(shape, y1, walls, colour);
    return shape;
  }
  function chimney(m: Point, along: Point, y: number, colour: Colour, long: number) {
    block(m, along, long, 0.3, y - 1.8, y + 0.75, "blank", 0, colour);
    block(m, along, long + 0.07, 0.37, y + 0.75, y + 0.85, "blank", 0, zinc);
    block(m, along, long * 0.4, 0.12, y + 0.85, y + 1.05, "blank", 0, dark);
  }
  return { face, wall, panel, lid, ledge, facadeWall, photoWall, slab, plane, flat, balconies, awning, dormer, onRoof, block, chimney };
}
export type Details = ReturnType<typeof createDetails>;
