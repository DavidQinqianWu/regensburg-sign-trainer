import { clamp, mapPoint, move } from "../algorithms/roads/geometry.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import { tileSize } from "./roadMesh.ts";
import { heightOn, type Strip } from "./surface.ts";
import { buildingKinds, unpackLine, type BuildingKind, type PackedBuilding } from "./surroundings.ts";

// Buildings from OSM outlines. Storeys, roofs and colours are used where they
// are mapped. Everything else is an estimate that never changes between
// visits, so a street keeps its look.

// Rows of the facade texture, one storey high and four windows wide.
export const facadeRows = ["blank", "home", "old", "door", "shopfront", "office", "hall", "gate", "church"] as const;
type Row = (typeof facadeRows)[number];
const plain: Point = [0, 0.5 / facadeRows.length];
export const baysPerRow = 4;

// Normals and linear colours are signed and unsigned bytes, to be normalised.
export type Shell = { positions: Float32Array; normals: Int8Array; uvs: Float32Array; colors: Uint8Array; index: Uint32Array };
export type BuildingTile = { walls: Shell; roofs: Shell; drawn: number; pushed: number; clipped: number; dropped: number };
type Colour = readonly [number, number, number];
type Xyz = readonly [number, number, number];
type Outcome = { outline: Point[]; change?: "pushed" | "clipped" } | undefined;

// Collects one mesh. The buffers are kept from tile to tile, because growing
// new lists for every tile keeps the garbage collector busy while driving.
function createWriter() {
  let positions = new Float32Array(60000),
    normals = new Int8Array(60000),
    colors = new Uint8Array(60000),
    uvs = new Float32Array(40000),
    index = new Uint32Array(40000);
  let vertices = 0,
    corners = 0;
  function grow<A extends Float32Array | Int8Array | Uint8Array | Uint32Array>(old: A): A {
    const bigger = new (old.constructor as new (length: number) => A)(old.length * 2);
    bigger.set(old);
    return bigger;
  }
  return {
    get vertices() {
      return vertices;
    },
    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: Colour) {
      const at = vertices * 3;
      if (at + 3 > positions.length) [positions, normals, colors, uvs] = [grow(positions), grow(normals), grow(colors), grow(uvs)];
      positions[at] = x;
      positions[at + 1] = y;
      positions[at + 2] = z;
      normals[at] = Math.round(nx * 127);
      normals[at + 1] = Math.round(ny * 127);
      normals[at + 2] = Math.round(nz * 127);
      colors[at] = Math.min(255, c[0] * 255 + 0.5);
      colors[at + 1] = Math.min(255, c[1] * 255 + 0.5);
      colors[at + 2] = Math.min(255, c[2] * 255 + 0.5);
      uvs[vertices * 2] = u;
      uvs[vertices * 2 + 1] = v;
      vertices++;
    },
    triangle(a: number, b: number, c: number) {
      if (corners + 3 > index.length) index = grow(index);
      index[corners++] = a;
      index[corners++] = b;
      index[corners++] = c;
    },
    finish(): Shell {
      const out = {
        positions: positions.slice(0, vertices * 3),
        normals: normals.slice(0, vertices * 3),
        colors: colors.slice(0, vertices * 3),
        uvs: uvs.slice(0, vertices * 2),
        index: index.slice(0, corners),
      };
      vertices = corners = 0;
      return out;
    },
  };
}
type Writer = ReturnType<typeof createWriter>;

// Colours are written as in CSS and stored linear, as the renderer needs them.
const linear = (hex: number): Colour =>
  [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 255) / 255;
    return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as unknown as Colour;
const shade = (c: Colour, by: number): Colour => [c[0] * by, c[1] * by, c[2] * by];
const plaster = [0xefe6cf, 0xe8d3a0, 0xf1e4b0, 0xdedcd4, 0xe0beae, 0xccd5bb, 0xf3efe4, 0xe3cfae, 0xf0ece2].map(linear);
const oldPlaster = [0xe6c988, 0xefdfb2, 0xdcab94, 0xc3cdaa, 0xe9dcc4, 0xd8b478, 0xefe9da, 0xcfc9ba, 0xe2c2a6, 0xd9a978].map(linear);
const cladding = [0xc9cdcf, 0xdcdcd6, 0xb4bfc6, 0xd5cfc0, 0xe4e4e0].map(linear);
const tiled = [0xb05f45, 0xa25139, 0xbb6e50, 0x99583f, 0x8c5644, 0xac6a4c].map(linear);
const slate = linear(0x666a70),
  gravel = linear(0x9a9a94),
  copper = linear(0x86a596),
  stone = linear(0xcfc8b4),
  sheet = linear(0xa5abae);

const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function signedArea(ring: readonly Point[]) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  return sum / 2;
}
function centroid(ring: readonly Point[]): Point {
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
function crossesItself(ring: readonly Point[]) {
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
function tidy(ring: Point[], slack = 0.08) {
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
        return p === a || p === b || p === c || cross(a, b, p) < -1e-9 || cross(b, c, p) < -1e-9 || cross(c, a, p) < -1e-9;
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
function boxAround(ring: readonly Point[]) {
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
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export function createBuildingMesher(map: Regensburg, source: PackedBuilding[]) {
  const { surface, mesher } = map;
  const walls = createWriter(),
    roofs = createWriter();
  const key = (i: number, j: number) => i + ":" + j;

  // Only the first point and the area are read here. Outlines are unpacked
  // when their tile is drawn.
  type Block = { items: PackedBuilding[]; built: number; levels: number; known: number };
  const blocks = new Map<string, Block>();
  for (const b of source) {
    const o = b[5];
    if (o.length < 6) continue;
    const k = key(Math.floor(o[0]! / 10 / tileSize), Math.floor(o[1]! / 10 / tileSize));
    let block = blocks.get(k);
    if (!block) blocks.set(k, (block = { items: [], built: 0, levels: 0, known: 0 }));
    block.items.push(b);
    let x = 0,
      z = 0,
      twice = 0;
    for (let i = 2; i < o.length; i += 2) {
      const [u, v] = [x + o[i]!, z + o[i + 1]!];
      twice += x * v - u * z;
      [x, z] = [u, v];
    }
    const area = Math.abs(twice) / 200;
    block.built += area;
    if (b[1] && area > 50) {
      block.levels += b[1];
      block.known++;
    }
  }
  // Old towns are packed with small houses, business parks with large halls.
  function around(i: number, j: number) {
    let tiles = 0,
      count = 0,
      built = 0,
      levels = 0,
      known = 0;
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) {
        const block = blocks.get(key(a, b));
        if (!block) continue;
        tiles++;
        count += block.items.length;
        built += block.built;
        levels += block.levels;
        known += block.known;
      }
    const cover = built / (tiles || 1) / tileSize ** 2;
    return { dense: cover > 0.27 && built / (count || 1) < 420, levels: known > 4 ? levels / known : 0 };
  }

  // Roads that this outline may touch, with some room for rounded corners.
  function stripsNear(ring: readonly Point[], reach: number) {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of ring) [x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)];
    const found = new Set<Strip>();
    for (let x = x0; x < x1 + 32; x += 32)
      for (let z = z0; z < z1 + 32; z += 32)
        for (const s of surface.near(Math.min(x, x1), Math.min(z, z1))) {
          const [ex, ez] = [s.x + s.ux * s.length, s.z + s.uz * s.length];
          const room = s.half + reach;
          if (Math.max(s.x, ex) + room > x0 && Math.min(s.x, ex) - room < x1 && Math.max(s.z, ez) + room > z0 && Math.min(s.z, ez) - room < z1) found.add(s);
        }
    return [...found];
  }
  // Signs and signals must stay visible, so walls also keep clear of the view
  // towards them. Each is a narrow strip along the last metres before it.
  const views = new Map<string, Strip[]>();
  const viewCell = 32;
  const post = {} as Road;
  function watch(p: Point, yaw: number) {
    const start = move(p, yaw, -14);
    const s: Strip = { road: post, i: 0, x: start[0], z: start[1], ux: Math.sin(yaw), uz: -Math.cos(yaw), length: 14.4, half: 0.2, heights: [0, 0] };
    const k = key(Math.floor(p[0] / viewCell), Math.floor(p[1] / viewCell));
    if (!views.has(k)) views.set(k, []);
    views.get(k)!.push(s);
  }
  for (const s of map.traffic.signs) watch(mapPoint(s), ((s.heading ?? 0) * Math.PI) / 180);
  for (const c of map.net.controls) if (!c.stop && !c.giveWay && c.lanes) watch(move(c.point, c.yaw, 0.3, c.edge + 0.75), c.yaw);
  function viewsNear(ring: readonly Point[]) {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of ring) [x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)];
    const out: Strip[] = [];
    for (let i = Math.floor((x0 - 15) / viewCell); i <= Math.floor((x1 + 15) / viewCell); i++)
      for (let j = Math.floor((z0 - 15) / viewCell); j <= Math.floor((z1 + 15) / viewCell); j++)
        for (const s of views.get(key(i, j)) ?? []) out.push(s);
    return out;
  }
  const room = 0.35; // Between a wall and the asphalt.
  const across = (s: Strip, x: number, z: number) => (x - s.x) * -s.uz + (z - s.z) * s.ux;
  const along = (s: Strip, x: number, z: number) => (x - s.x) * s.ux + (z - s.z) * s.uz;
  function strike(strips: Strip[], [x, z]: Point) {
    let deepest: Strip | undefined,
      depth = 0;
    let close = 0,
      road: Road | undefined;
    for (const s of strips) {
      const a = along(s, x, z);
      if (a < -room || a > s.length + room) continue;
      const d = Math.abs(across(s, x, z));
      if (s.half + room - d > depth) [deepest, depth] = [s, s.half + room - d];
      if (d < s.half + 9 && s.road !== post) {
        if (s.road !== road) close++;
        road = s.road;
      }
    }
    if (deepest) return deepest;
    // The exact outline of the asphalt only matters near corners and tapers.
    return (close > 1 || road?.refuges) && mesher.paved([x, z], undefined, 0) ? "corner" : undefined;
  }
  function samples(ring: readonly Point[], spacing: number) {
    const out: Point[] = [];
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / spacing));
      for (let k = 0; k < n; k++) out.push(mix(a, b, k / n));
    });
    return out;
  }
  // Road widths are estimates, so walls in narrow lanes give way: first by
  // moving back, then by losing the part beyond the kerb.
  function clear(ring: Point[], strips: Strip[], cut = true): Outcome {
    const free = (r: Point[]) => !samples(r, 1).some((p) => strike(strips, p));
    if (!strips.length || free(ring)) return { outline: ring };
    const middle = centroid(ring);
    const area = signedArea(ring);
    const moved = samples(ring, 2);
    let far = 0;
    for (const p of moved) {
      const [x, z] = p;
      for (let turn = 0; turn < 10; turn++) {
        const hit = strike(strips, p);
        if (!hit) break;
        if (hit === "corner") {
          const d = Math.hypot(middle[0] - p[0], middle[1] - p[1]) || 1;
          p[0] += ((middle[0] - p[0]) / d) * 0.5;
          p[1] += ((middle[1] - p[1]) / d) * 0.5;
        } else {
          const side = Math.sign(across(hit, ...middle)) || 1;
          const by = side * (hit.half + room + 0.05) - across(hit, p[0], p[1]);
          p[0] += -hit.uz * by;
          p[1] += hit.ux * by;
        }
      }
      far = Math.max(far, Math.hypot(p[0] - x, p[1] - z));
    }
    const pushed = tidy(moved, 0.15);
    if (far < 5 && signedArea(pushed) > area * 0.6 && !crossesItself(pushed) && free(pushed)) return { outline: pushed, change: "pushed" };

    if (!cut) return;
    let rest = ring;
    for (let turn = 0; turn < 6; turn++) {
      const hits = samples(rest, 1).map((p) => strike(strips, p));
      const hit = hits.find((s) => s && s !== "corner") as Strip | undefined;
      if (!hit) break;
      const halves = [1, -1].map((side) => {
        const depth = (p: Point) => side * across(hit, ...p) - hit.half - room - 0.05;
        const out: Point[] = [];
        rest.forEach((a, i) => {
          const b = rest[(i + 1) % rest.length]!;
          const [d, e] = [depth(a), depth(b)];
          if (d >= 0) out.push(a);
          if (d >= 0 !== e >= 0) out.push(mix(a, b, d / (d - e)));
        });
        return out.length > 2 ? out : [];
      });
      const [a, b] = halves.map((h) => (h.length ? signedArea(h) : 0)) as [number, number];
      rest = halves[a >= b ? 0 : 1]!;
      if (rest.length < 3) return;
      rest = tidy(rest);
    }
    if (rest.length > 2 && signedArea(rest) > Math.max(12, area * 0.35) && !crossesItself(rest) && free(rest)) return { outline: rest, change: "clipped" };
  }

  function build(i: number, j: number): BuildingTile {
    const tile = { drawn: 0, pushed: 0, clipped: 0, dropped: 0 };
    const block = blocks.get(key(i, j));
    if (!block) return { ...tile, walls: walls.finish(), roofs: roofs.finish() };
    const [ox, oz] = [i * tileSize, j * tileSize];
    const area = around(i, j);
    const shapes = block.items.map((b) => {
      const ring = tidy(unpackLine(b[5]), 0.05);
      return { b, ring, size: signedArea(ring) };
    });
    // A part that repeats what a larger outline already covers would flicker.
    const kept = shapes.filter(
      (s) =>
        s.size > 4 &&
        (buildingKinds[s.b[0] - 1] === "tower" ||
          !shapes.some((t) => {
            if (t === s || t.size < s.size || (t.size === s.size && shapes.indexOf(t) > shapes.indexOf(s))) return false;
            if (!inside(t.ring, centroid(s.ring))) return false;
            return s.ring.every((p, k) => inside(t.ring, mix(p, centroid(s.ring), 0.1)) && inside(t.ring, mix(mix(p, s.ring[(k + 1) % s.ring.length]!, 0.5), centroid(s.ring), 0.1)));
          })),
    );
    const towers = kept.filter((s) => buildingKinds[s.b[0] - 1] === "tower").map((s) => s.ring[0]!);
    for (const { b, ring } of kept) {
      const strips = stripsNear(ring, 9);
      // Passages and tunnels stay open instead of cutting the building.
      const open = strips.filter((s) => !s.road.tunnel);
      const outcome = clear(ring, open);
      // One sign in an odd place should not spoil the view of the others.
      if (outcome)
        for (const v of viewsNear(outcome.outline)) {
          if (!samples(outcome.outline, 1).some((p) => strike([v], p))) continue;
          open.push(v);
          const better = clear(outcome.outline, open, false);
          if (better) outcome.outline = better.outline;
          else open.pop();
          if (better) outcome.change ??= "pushed";
        }
      if (!outcome) {
        tile.dropped++;
        continue;
      }
      if (outcome.change) tile[outcome.change]++;
      tile.drawn++;
      erect([ox, oz], b, outcome.outline, strips, area, towers);
    }
    return { ...tile, walls: walls.finish(), roofs: roofs.finish() };
  }

  function erect([ox, oz]: Point, packed: PackedBuilding, world: Point[], strips: Strip[], near: { dense: boolean; levels: number }, towers: Point[]) {
    let seed = Math.imul(packed[5][0]! * 73856093 + packed[5][1]! * 19349663 + 1, 1274126177);
    const chance = () => {
      seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 374761393;
      return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
    };
    const pick = <A>(list: readonly A[]) => list[Math.floor(chance() * list.length)]!;

    const ring = world.map((p): Point => [p[0] - ox, p[1] - oz]);
    const size = signedArea(ring);
    const box = boxAround(ring);
    if (!box) return;
    let perimeter = 0;
    ring.forEach((p, i) => (perimeter += Math.hypot(ring[(i + 1) % ring.length]![0] - p[0], ring[(i + 1) % ring.length]![1] - p[1])));
    // Width of one wing, also for buildings with several of them.
    const wing = Math.min(box.width, (2.6 * size) / perimeter);
    const filled = size / (box.length * box.width);

    let kind: BuildingKind = buildingKinds[packed[0] - 1] ?? "house";
    // "building=yes" says nothing, but its size does.
    if (kind === "house" && size < 38) kind = "shed";
    if (kind === "house" && size > 900 && !near.dense && !packed[1] && wing > 18) kind = "industry";
    const old = near.dense && kind !== "industry" && kind !== "shed";

    let low = Infinity,
      high = -Infinity;
    for (const p of world) {
      const { y } = mesher.groundAt(...p);
      [low, high] = [Math.min(low, y), Math.max(high, y)];
    }
    const floor = low + (high - low) * 0.5 + 0.1;

    // Storeys and heights.
    const tagged = packed[2] / 10;
    const usual = near.levels ? near.levels + chance() - 0.5 : 0;
    const guess = {
      house: old ? (size < 70 ? 2.6 : 3.4) + chance() * 1.2 : size > 260 ? 2.6 : 1.4 + chance(),
      flats: old ? 3.6 + chance() : size < 220 ? 2.2 + chance() : 3 + chance() * 1.2,
      shop: old ? 3 + chance() : size > 450 ? 1 : 1.6 + chance(),
      public: old ? 3 : size < 300 ? 1.6 : 2.6 + chance(),
      industry: 1,
      shed: 1,
      church: 1,
      cathedral: 1,
      tower: 6,
    }[kind];
    const lived = kind === "house" || kind === "flats";
    let storeys = packed[1] || Math.max(1, Math.round(lived && usual && size > 50 ? (guess + usual) / 2 : guess));
    let [first, other] = { house: [2.9, 2.8], flats: [3, 2.85], shop: [storeys > 1 ? 3.8 : 5.4, 3.2], public: [3.6, 3.5], industry: [clamp(4.5 + Math.sqrt(size) * 0.07, 5, 9.5), 3.6], shed: [2.55, 2.6], church: [clamp(box.width * 0.62, 4.5, 15), 0], cathedral: [20, 0], tower: [3.6, 3.6] }[kind] as [number, number];
    if (old) [first, other] = [3.6, 3.15];
    if (kind === "church") storeys = 1;

    // Roof.
    const regular = filled > 0.87 && (ring.length === 4 || (box.length * box.width - size) / perimeter < 0.3);
    let roof = ["", "flat", "gabled", "hipped", "pyramid", "flat"][packed[3]]!;
    if (!roof) {
      if (kind === "tower") roof = "pyramid";
      else if (kind === "church") roof = "gabled";
      else if (kind === "shed") roof = size > 20 && size < 70 && box.width > 4 && chance() < 0.35 ? "gabled" : "flat";
      else if (kind === "industry") roof = wing < 22 && chance() < 0.4 ? "gabled" : "flat";
      else if (kind === "shop" && !old) roof = size < 350 && chance() < 0.6 ? "gabled" : "flat";
      else if (wing > (old ? 22 : 17)) roof = "flat";
      else roof = chance() < (wing > 13 ? 0.7 : old ? 0.2 : 0.25) ? "hipped" : "gabled";
    }
    // A gable spans the whole box, which can reach further than a cut outline.
    const wide = () => samples(box.corners, 1).some(([x, z]) => strike(strips.filter((s) => !s.road.tunnel), [x + ox, z + oz]));
    if (roof === "gabled" && (!regular || (ring.length !== 4 && wide()))) roof = "hipped";
    if (roof === "pyramid" && (box.length > box.width * 1.6 || filled < 0.6)) roof = "hipped";
    const slope = kind === "church" ? 1.25 : kind === "industry" || kind === "shop" ? 0.28 : kind === "shed" ? 0.5 : old ? 0.95 + chance() * 0.25 : 0.65 + chance() * 0.3;
    const rise = roof === "flat" ? 0 : roof === "pyramid" ? box.width * (kind === "tower" ? 0.75 : 0.45) : Math.min((roof === "gabled" ? box.width : wing * 1.1) / 2, kind === "church" ? 9 : 7.5) * slope;
    // Terraces of equal height would flicker where their roofs meet.
    const jitter = chance() * 0.22;
    let tall = first + (storeys - 1) * other + jitter;
    if (kind === "tower" && !packed[1]) tall = clamp(box.width * 3.2, 9, 34);
    if (tagged) {
      tall = Math.max(2.2, tagged - rise);
      if (kind !== "cathedral" && kind !== "church" && kind !== "industry" && !packed[1]) storeys = Math.max(1, Math.round((tall - first) / other) + 1);
    }
    if (kind === "tower") storeys = Math.max(1, Math.round(tall / 4));
    if (kind === "cathedral") tall = 20;
    if (storeys > 1) {
      if (tagged || kind === "tower") first = Math.min(first, tall / storeys + 0.4);
      other = (tall - first) / (storeys - 1);
    } else first = tall;

    // Mapped colours are names or web colours, far stronger than real paint.
    const own = /^[0-9a-f]{6}$/i.test(packed[4]) ? (linear(parseInt(packed[4], 16)).map((v, k) => v * 0.6 + plaster[0]![k]! * 0.3) as unknown as Colour) : undefined;
    const coat = own ?? (kind === "industry" || (kind === "shop" && !old && size > 450 && storeys < 3) ? pick(cladding) : kind === "cathedral" ? stone : kind === "tower" ? pick([stone, plaster[0]!, plaster[6]!]) : kind === "church" ? pick([plaster[6]!, plaster[0]!, plaster[2]!]) : pick(old ? oldPlaster : plaster));
    const cover = kind === "industry" || kind === "shop" ? pick([sheet, slate, tiled[4]!]) : kind === "cathedral" ? copper : !old && chance() < 0.13 ? slate : pick(tiled);

    const street = (p: Point, q: Point) => {
      const [x, z] = [(p[0] + q[0]) / 2 + ox, (p[1] + q[1]) / 2 + oz];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [nx, nz] = [(q[1] - p[1]) / d, -(q[0] - p[0]) / d];
      return strips.some((s) => {
        const a = clamp(along(s, x, z), 0, s.length);
        const [ex, ez] = [s.x + s.ux * a - x, s.z + s.uz * a - z];
        const gap = Math.hypot(ex, ez);
        return gap < s.half + 9 && ex * nx + ez * nz > gap * 0.6;
      });
    };
    const trade = kind === "shop" || (old && storeys > 1 && chance() < 0.4);

    // Walls, storey by storey.
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 0.03) return;
      const front = length > 2 && street(p, q);
      const rows = facade(kind, old, trade, front, length, size, storeys);
      for (const [from, to, base] of openings(p, q, length)) {
        const [a, b] = [mix(p, q, from), mix(p, q, to)];
        const bays = (rows.bay ? Math.max(1, Math.round(length / rows.bay)) : 0) * (to - from);
        const start = Math.floor(chance() * baysPerRow);
        if (base === undefined) wall(a, b, low - 0.8, floor, "blank", 0, 0, shade(coat, 0.62), shade(coat, 0.62));
        const bottom = base ?? -Infinity;
        let y = floor;
        for (let n = 0; n < storeys; n++) {
          const top = floor + (n ? first + n * other : first);
          const row = n ? rows.upper : rows.ground;
          if (y >= bottom - 0.01) wall(a, b, y, top, row, start, bays, n ? coat : shade(coat, 0.86), coat);
          else if (top > bottom) wall(a, b, bottom, top, "blank", 0, 0, coat, coat);
          y = top;
        }
      }
    });
    const eave = floor + tall;
    const top = kind === "cathedral" ? cathedral() : cap(ring, box.corners, roof, eave, slope, rise);
    if (kind === "church") steeple();
    else if (lived && !old ? size > 60 && roof !== "flat" : old && roof !== "flat") chimney(top);

    // The part of a side above a passage starts higher up.
    function openings(p: Point, q: Point, length: number) {
      const holes: [number, number, number][] = [];
      for (const s of strips) {
        if (!s.road.tunnel) continue;
        const [px, pz, qx, qz] = [p[0] + ox, p[1] + oz, q[0] + ox, q[1] + oz];
        let [from, to] = [0, 1];
        const limit = (a: number, b: number, least: number, most: number) => {
          if (Math.abs(b - a) < 1e-6) {
            if (a < least || a > most) to = -1;
            return;
          }
          const [t, u] = [(least - a) / (b - a), (most - a) / (b - a)];
          from = Math.max(from, Math.min(t, u));
          to = Math.min(to, Math.max(t, u));
        };
        const wide = s.half + 0.95;
        limit(across(s, px, pz), across(s, qx, qz), -wide, wide);
        limit(along(s, px, pz), along(s, qx, qz), -1.5, s.length + 1.5);
        if ((to - from) * length < 0.1) continue;
        const lid = heightOn(s, along(s, px + (qx - px) * from, pz + (qz - pz) * from)) + 4.85;
        if (lid > low - 0.8) holes.push([from, to, lid]);
      }
      const out: [number, number, number?][] = [];
      let at = 0;
      for (const [from, to, lid] of holes.sort((a, b) => a[0] - b[0])) {
        if (from > at) out.push([at, from]);
        if (to > at) out.push([Math.max(at, from), to, lid]);
        at = Math.max(at, to);
      }
      if (at < 1) out.push([at, 1]);
      return out;
    }
    // Faces are convex. Three.js draws the counter-clockwise side.
    function face(to: Writer, points: readonly Xyz[], [nx, ny, nz]: Xyz, uv: (p: Xyz) => Point, colour: Colour) {
      const n = to.vertices;
      const [a, b, c] = points as [Xyz, Xyz, Xyz];
      const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const ahead = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz > 0;
      for (const p of points) to.vertex(p[0], p[1], p[2], nx, ny, nz, ...uv(p), colour);
      for (let k = 2; k < points.length; k++) to.triangle(n, n + (ahead ? k - 1 : k), n + (ahead ? k : k - 1));
    }
    // From p to q along the outline, so the inside is on the left.
    function wall(p: Point, q: Point, y0: number, y1: number, row: Row, start: number, bays: number, below: Colour, above: Colour) {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < 0.01 || y1 - y0 < 0.01) return;
      const k = facadeRows.indexOf(row);
      const v0 = (k + 0.02) / facadeRows.length,
        v1 = (k + 0.98) / facadeRows.length,
        u0 = start / baysPerRow,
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
    // A sloping face. Its texture runs up from the edge a-b, in metres.
    function slab(points: Xyz[], a: Point, b: Point, colour: Colour) {
      let normal: Xyz | undefined;
      for (let k = 2; k < points.length && !normal; k++) {
        const [p, q, r] = [points[0]!, points[k - 1]!, points[k]!];
        const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
        const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
        const size = Math.hypot(nx, ny, nz) * Math.sign(ny || 1);
        if (Math.abs(size) > 1e-3) normal = [nx / size, ny / size, nz / size];
      }
      if (!normal) return;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [ux, uz] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      const steep = 1 / Math.max(0.2, normal[1]);
      face(roofs, points, normal, ([x, , z]) => [((x - a[0]) * ux + (z - a[1]) * uz) / 2, (((x - a[0]) * -uz + (z - a[1]) * ux) * steep) / 2], colour);
    }
    function lid(shape: Point[], y: number, to: Writer, colour: Colour) {
      const n = to.vertices;
      for (const [x, z] of shape) to.vertex(x, y, z, 0, 1, 0, ...(to === roofs ? ([x / 2, z / 2] as const) : plain), colour);
      const t = triangulate(shape);
      for (let k = 0; k < t.length; k += 3) to.triangle(n + t[k]!, n + t[k + 2]!, n + t[k + 1]!);
    }
    // Returns the height of the ridge.
    function cap(shape: Point[], corners: Point[], form: string, y: number, slope: number, rise: number, colour = cover): number {
      if (form === "gabled") {
        const [a, b, c, d] = shape.length === 4 && !twisted(shape) ? longSideFirst(shape) : (corners as [Point, Point, Point, Point]);
        const [r, s] = [mix(d, a, 0.5), mix(b, c, 0.5)];
        const at = ([x, z]: Point, h: number): Xyz => [x, h, z];
        const eaves = (p: Point, ridge: Point) => {
          const half = Math.hypot(p[0] - ridge[0], p[1] - ridge[1]) || 1;
          const over = Math.min(0.45, half * 0.2);
          return at(mix(ridge, p, 1 + over / half), y - (rise * over) / half);
        };
        const peak = y + rise;
        slab([eaves(a, r), eaves(b, s), at(s, peak), at(r, peak)], a, b, colour);
        slab([eaves(c, s), eaves(d, r), at(r, peak), at(s, peak)], c, d, colour);
        for (const [p, q, m] of [[b, c, s], [d, a, r]] as const) {
          const w = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          const normal: Xyz = [(q[1] - p[1]) / w, 0, -(q[0] - p[0]) / w];
          face(walls, [at(p, y), at(q, y), at(m, peak)], normal, () => plain, coat);
          // Attic windows.
          if (rise < 2.6 || kind === "church" || kind === "industry" || kind === "shed") continue;
          const count = Math.max(1, Math.floor(w / 6));
          const wide = (count * 1.15) / w,
            out = 0.04;
          const [e, f] = [mix(p, q, 0.5 - wide), mix(p, q, 0.5 + wide)].map((v): Point => [v[0] + normal[0] * out, v[1] + normal[2] * out]) as [Point, Point];
          wall(e, f, y + 0.1, y + Math.min(2.5, rise * 0.62), old ? "old" : "home", 0, count, coat, coat);
        }
        return peak;
      }
      if (form === "pyramid") {
        const m = centroid(shape);
        shape.forEach((p, i) => {
          const q = shape[(i + 1) % shape.length]!;
          slab([[p[0], y, p[1]], [q[0], y, q[1]], [m[0], y + rise, m[1]]], p, q, colour);
        });
        return y + rise;
      }
      if (form === "hipped") {
        const h = hip(shape, rise / slope);
        for (const { a, b, c, d, from, to } of h.faces)
          slab([[a[0], y + from * slope, a[1]], [b[0], y + from * slope, b[1]], [c[0], y + to * slope, c[1]], [d[0], y + to * slope, d[1]]], a, b, colour);
        if (h.faces.length) {
          if (h.rest.length > 2) lid(h.rest, y + h.depth * slope, roofs, shade(colour, 0.9));
          return y + h.depth * slope;
        }
      }
      lid(shape, y, walls, gravel);
      return y;
    }
    function chimney(top: number) {
      if (chance() < 0.3) return;
      const [a, b, c, d] = box!.corners as [Point, Point, Point, Point];
      const t = 0.2 + chance() * 0.6;
      const m = mix(mix(a, b, t), mix(d, c, t), 0.42);
      if (inside(ring, m)) block(m, [b[0] - a[0], b[1] - a[1]], 0.35, 0.35, top - 1.6, top + 0.8, "blank", 0, shade(cover, 0.85));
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
    // A tower with a spire at the western end, where the entrance is.
    function steeple() {
      if (towers.some((t) => world.some((p) => Math.hypot(p[0] - t[0], p[1] - t[1]) < 25))) return;
      const [a, b, c, d] = box!.corners as [Point, Point, Point, Point];
      const [w, e] = [mix(d, a, 0.5), mix(b, c, 0.5)];
      const [from, to] = w[0] <= e[0] ? [w, e] : [e, w];
      const half = size < 130 ? 0.9 : clamp(box!.width * 0.2, 1.8, 4);
      const along: Point = [to[0] - from[0], to[1] - from[1]];
      const base = size < 130 ? top - 1.2 : floor;
      const up = size < 130 ? top + 2.2 : Math.max(top + half * 2.2, floor + half * 8);
      for (let t = half + 0.1; t < box!.length / 2; t += 1) {
        const m = mix(from, to, t / box!.length);
        const n = Math.hypot(...along) || 1;
        const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([u, v]): Point => [m[0] + ((along[0] * u! - along[1] * v!) * half) / n, m[1] + ((along[1] * u! + along[0] * v!) * half) / n]);
        if (!corners.every((p) => inside(ring, p))) continue;
        const shape = block(m, along, half, half, base, up, "church", size < 130 ? 1 : 3, coat);
        cap(shape, shape, "pyramid", up, 1, half * (size < 130 ? 3 : 4.4), chance() < 0.5 ? copper : slate);
        return;
      }
    }
    // The Dom: aisles, a high nave with a crossing, and two pointed towers of
    // 105 metres above the western front.
    function cathedral() {
      const [a, b, c, d] = box!.corners as [Point, Point, Point, Point];
      const [w, e] = [mix(d, a, 0.5), mix(b, c, 0.5)];
      const [from, to] = w[0] <= e[0] ? [w, e] : [e, w];
      const axis: Point = [to[0] - from[0], to[1] - from[1]];
      const n = Math.hypot(...axis);
      const [ux, uz] = [axis[0] / n, axis[1] / n];
      const at = (u: number, v: number): Point => [from[0] + ux * u - uz * v, from[1] + uz * u + ux * v];
      const wide = Math.min(38, box!.width);
      lid(ring, eave, walls, copper);
      const nave = Math.min(8, wide * 0.21);
      const body = block(at(n * 0.54, 0), axis, n * 0.42, nave, eave - 1, floor + 32, "church", 1, coat);
      cap(body, body, "gabled", floor + 32, 1.4, nave * 1.4, copper);
      const arm = block(at(n * 0.62, 0), [-axis[1], axis[0]], wide * 0.42, nave * 0.9, eave - 1, floor + 31, "church", 1, coat);
      cap(arm, arm, "gabled", floor + 31, 1.4, nave * 1.3, copper);
      const half = clamp(wide * 0.17, 4, 6.2);
      for (const side of [-1, 1]) {
        const m = at(half + 1.5, side * (wide / 2 - half - 1));
        const shaft = block(m, axis, half, half, floor, floor + 52, "church", 4, coat);
        const upper = block(m, axis, half * 0.8, half * 0.8, floor + 52, floor + 68, "church", 1, coat);
        lid(shaft, floor + 52, walls, coat);
        // The octagon of the spire touches the sides of the shaft.
        const ends = upper.flatMap((p, i) => [mix(p, upper[(i + 1) % 4]!, 0.29), mix(p, upper[(i + 1) % 4]!, 0.71)]);
        lid(upper, floor + 68, walls, coat);
        cap(ends, ends, "pyramid", floor + 68, 1, 37, shade(coat, 0.8));
        for (const p of upper) cap(small(p, 0.9), [], "pyramid", floor + 68, 1, 9, shade(coat, 0.85));
      }
      return floor + 105;
    }
  }
  return { build, keys: [...blocks.keys()], index: blocks };
}

const small = ([x, z]: Point, r: number): Point[] => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
const twisted = (q: Point[]) => q.some((p, i) => cross(p, q[(i + 1) % 4]!, q[(i + 2) % 4]!) <= 0);
function longSideFirst([a, b, c, d]: Point[]): [Point, Point, Point, Point] {
  const size = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  return size(a!, b!) + size(c!, d!) >= size(b!, c!) + size(d!, a!) ? [a!, b!, c!, d!] : [b!, c!, d!, a!];
}

function facade(kind: BuildingKind, old: boolean, trade: boolean, front: boolean, length: number, size: number, storeys: number): { ground: Row; upper: Row; bay: number } {
  if (kind === "cathedral") return { ground: "church", upper: "church", bay: 6 };
  if (kind === "church") return { ground: length > 3 ? "church" : "blank", upper: "blank", bay: size < 130 ? 3 : 4.6 };
  if (kind === "tower") return { ground: "blank", upper: length > 2.5 ? "old" : "blank", bay: 4 };
  if (kind === "shed") return { ground: front && size > 12 ? "gate" : "blank", upper: "blank", bay: 2.9 };
  if (length < 1.7) return { ground: "blank", upper: "blank", bay: 0 };
  if (kind === "industry") return { ground: front && length < 40 ? "gate" : "hall", upper: "hall", bay: 5.5 };
  if (trade && front) return { ground: "shopfront", upper: old ? "old" : "office", bay: old ? 2.3 : 3 };
  if (kind === "shop") return size > 450 && !old && storeys < 3 ? { ground: "hall", upper: "office", bay: 5 } : { ground: "door", upper: "office", bay: 3 };
  if (kind === "public") return { ground: "office", upper: old ? "old" : "office", bay: 2.9 };
  const upper = old ? "old" : "home";
  return { ground: front ? "door" : upper, upper, bay: old ? 2.2 : 3 };
}

// Moves all sides inwards at the same pace, as rain sees a hipped roof. It
// stops where the outline would fall apart, which leaves a small flat top.
type Face = { a: Point; b: Point; c: Point; d: Point; from: number; to: number };
export function hip(outline: Point[], limit: number) {
  const faces: Face[] = [];
  let rest = outline,
    depth = 0;
  if (outline.length > 36) limit = Math.min(limit, 2.5);
  for (let turn = 0; turn < 40 && rest.length > 2 && depth < limit - 0.01; turn++) {
    const n = rest.length;
    const sides = rest.map((p, i) => {
      const q = rest[(i + 1) % n]!;
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return { x: (q[0] - p[0]) / d, z: (q[1] - p[1]) / d, d };
    });
    const pace = sides.map((s, i): Point => {
      const r = sides[(i + n - 1) % n]!;
      const spread = 1 + r.x * s.x + r.z * s.z;
      return [-(r.z + s.z) / spread, (r.x + s.x) / spread];
    });
    // A needle would shoot across the roof.
    if (pace.some((v) => !(Math.hypot(...v) < 6))) break;
    let step = limit - depth;
    sides.forEach((s, i) => {
      const [v, w] = [pace[i]!, pace[(i + 1) % n]!];
      const shrink = (v[0] - w[0]) * s.x + (v[1] - w[1]) * s.z;
      if (shrink > 1e-6) step = Math.min(step, s.d / shrink);
    });
    const shifted = (t: number) => rest.map((p, i): Point => [p[0] + pace[i]![0] * t, p[1] + pace[i]![1] * t]);
    const sound = (r: Point[]) => signedArea(r) > -0.01 && !crossesItself(r);
    let next = shifted(step);
    const whole = sound(next);
    if (!whole) {
      let [good, bad] = [0, step];
      for (let k = 0; k < 6; k++) {
        const t = (good + bad) / 2;
        if (sound(shifted(t))) good = t;
        else bad = t;
      }
      step = good * 0.98;
      next = shifted(step);
    }
    if (step > 0.02 || whole)
      rest.forEach((a, i) => faces.push({ a, b: rest[(i + 1) % n]!, c: next[(i + 1) % n]!, d: next[i]!, from: depth, to: depth + step }));
    else next = rest;
    depth += step;
    rest = next.filter((p, i) => Math.hypot(p[0] - next[(i + 1) % n]![0], p[1] - next[(i + 1) % n]![1]) > 0.03);
    if (!whole) break;
  }
  // A closed ridge has no flat top.
  if (rest.length > 2 && signedArea(rest) < 0.05) rest = [];
  return { faces, rest, depth };
}
