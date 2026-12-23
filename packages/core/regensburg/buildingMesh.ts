import { clamp, mapPoint, move } from "../algorithms/roads/geometry.ts";
import type { Point, Road } from "../data/roads.ts";
import { createDetails, type WallPlan } from "./buildingDetails.ts";
import type { Regensburg } from "./city.ts";
import { exactStoreys, facadeOf, plain, storeysFor, styleOf, type Row, type Style } from "./facade.ts";
import { paint, type Fronts, type RoadBoard } from "./fronts.ts";
import { outlineIndex, unpackModel } from "./lod2.ts";
import { eavesOf, ends, roofPlane, splitModel, wallPlan, type Eave } from "./modelMesh.ts";
import { boxAround, centroid, cross, crossesItself, inside, keep, mix, offset, signedArea, tidy } from "./outline.ts";
import { tileSize } from "./roadMesh.ts";
import { createWriter, linear, shade, type Colour, type Shell, type Xyz } from "./shell.ts";
import { heightOn, type Strip } from "./surface.ts";
import { buildingKinds, landmarkKinds, unpackLine, type BuildingKind, type PackedBuilding, type SurroundingsSource } from "./surroundings.ts";

export { inside, signedArea, triangulate } from "./outline.ts";
export type { Shell } from "./shell.ts";

// Buildings from measured models along the roads that have them, and from OSM
// outlines elsewhere. Storeys, roofs and colours are used where they are
// mapped. Everything else is an estimate that never changes between visits,
// so a street keeps its look.

/** `at` is the middle of the board. With a post, the ground below it. */
export type PlacedBoard = Pick<RoadBoard, "faces" | "w" | "h" | "text" | "fg" | "bg"> & { at: Xyz; ground?: number };
export type BuildingTile = { walls: Shell; roofs: Shell; photos: Shell; boards: PlacedBoard[]; drawn: number; pushed: number; clipped: number; dropped: number };
type Outcome = { outline: Point[]; change?: "pushed" | "clipped" } | undefined;

// Plaster as it is painted in Regensburg: cream, white, ochre, pale green,
// rose and grey, stronger in the old town.
const plaster = [0xf2ead6, 0xf5f2ea, 0xf3f1ec, 0xeeeae0, 0xead9ae, 0xe6cd9c, 0xd9dfc9, 0xe8cfc3, 0xdcdad4, 0xf0e3c0, 0xe4d8c6, 0xd5d8da].map(linear);
const oldPlaster = [0xe9cf96, 0xf0e2ba, 0xdfb49f, 0xc9d2b2, 0xece1cc, 0xdcbd84, 0xf1ece0, 0xd2cdc0, 0xe6caaf, 0xdfb584, 0xcfa793, 0xd9d6cd].map(linear);
const cladding = [0xc9cdcf, 0xdcdcd6, 0xb4bfc6, 0xd5cfc0, 0xe4e4e0].map(linear);
const planks = linear(0x9c8468);
const tiled = [0xa65d47, 0x9a5240, 0xad6a51, 0x8f5742, 0x845348, 0xa0674e, 0x7a5c52].map(linear);
const slate = linear(0x666a70),
  gravel = linear(0x9a9a94),
  copper = linear(0x86a596),
  stone = linear(0xcfc8b4),
  sheet = linear(0xa5abae),
  zinc = linear(0x8d9496);

export function createBuildingMesher(map: Regensburg, source: PackedBuilding[], landmarks: SurroundingsSource["landmarks"] = [], fronts?: Fronts) {
  const { surface, mesher } = map;
  const walls = createWriter(),
    roofs = createWriter(),
    photos = createWriter();
  let boards: PlacedBoard[] = [];
  const details = createDetails(walls, roofs, photos);
  const { face, facadeWall, lid, ledge, slab, block } = details;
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
  // Houses with a mapped shop get shop windows.
  const trades = new Map<string, Point[]>();
  for (const [kind, , x, z] of landmarks) {
    if (!/^(supermarket|food|shop|bank|health)$/.test(landmarkKinds[kind - 1] ?? "")) continue;
    const k = key(Math.floor(x / tileSize), Math.floor(z / tileSize));
    if (!trades.has(k)) trades.set(k, []);
    trades.get(k)!.push([x, z]);
  }
  const trading = (ring: Point[]) => {
    const cells = new Set(ring.map(([x, z]) => key(Math.floor(x / tileSize), Math.floor(z / tileSize))));
    return [...cells].some((k) => trades.get(k)?.some((p) => inside(ring, p)));
  };
  // Measured houses know their neighbours, because shared walls have no
  // windows and no eaves.
  const measured = source.filter((b) => b[6]);
  let neighbours: ReturnType<typeof outlineIndex> | undefined;
  const measuredAt = (p: Point) => (neighbours ??= outlineIndex(measured.map((b) => unpackLine(b[5])))).at(p).map((k) => measured[k]!);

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
  const roadSlack = 0.4; // How far a measured wall may stand on it.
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
    boards = (fronts?.boards(i, j) ?? []).flatMap((b) => standing(b, i, j) ?? []);
    const finish = () => ({ ...tile, walls: walls.finish(), roofs: roofs.finish(), photos: photos.finish(), boards });
    const block = blocks.get(key(i, j));
    if (!block) return finish();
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
        (s.b[6] !== undefined ||
          buildingKinds[s.b[0] - 1] === "tower" ||
          !shapes.some((t) => {
            if (t === s || t.b[6] || t.size < s.size || (t.size === s.size && shapes.indexOf(t) > shapes.indexOf(s))) return false;
            if (!inside(t.ring, centroid(s.ring))) return false;
            return s.ring.every((p, k) => inside(t.ring, mix(p, centroid(s.ring), 0.1)) && inside(t.ring, mix(mix(p, s.ring[(k + 1) % s.ring.length]!, 0.5), centroid(s.ring), 0.1)));
          })),
    );
    const towers = kept.filter((s) => buildingKinds[s.b[0] - 1] === "tower").map((s) => s.ring[0]!);
    for (const { b, ring } of kept) {
      const strips = stripsNear(ring, 9);
      if (b[6]) {
        const result = erectModel([ox, oz], b, ring, strips, area);
        if (result !== "dropped") tile.drawn++;
        if (result !== "drawn") tile[result]++;
        continue;
      }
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
    return finish();
  }
  // A large sign beside the road. Its place is read from photos, so it moves
  // away from the asphalt if it has to.
  function standing({ at: [x, z], y, post, ...look }: RoadBoard, i: number, j: number): PlacedBoard | undefined {
    const turn = (look.faces * Math.PI) / 180;
    const [ux, uz] = [Math.cos(turn), Math.sin(turn)];
    const strips = stripsNear([[x, z], [x + 0.1, z], [x, z + 0.1]], 9).filter((s) => !s.road.tunnel);
    const clear = (p: Point) => [-0.5, 0, 0.5].every((t) => !strike(strips, [p[0] + ux * look.w * t, p[1] + uz * look.w * t]));
    const ground = mesher.groundAt(x, z).y;
    let p: Point | undefined = y - look.h / 2 > 4.7 && !post ? [x, z] : undefined;
    for (let away = 0; away <= 6 && !p; away += 0.5) for (let k = 0; k < (away ? 12 : 1) && !p; k++) {
      const q: Point = [x + Math.cos((k * Math.PI) / 6) * away, z + Math.sin((k * Math.PI) / 6) * away];
      if (clear(q)) p = q;
    }
    return p && { ...look, at: [p[0] - i * tileSize, ground + y, p[1] - j * tileSize], ...(post && { ground }) };
  }
  // Every choice about a building comes from its position, so it looks the
  // same on every visit.
  function diceFor(packed: PackedBuilding) {
    let seed = Math.imul(packed[5][0]! * 73856093 + packed[5][1]! * 19349663 + 1, 1274126177);
    return () => {
      seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 374761393;
      return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32;
    };
  }
  type Dice = () => number;
  const pick = <A>(chance: Dice, list: readonly A[]) => list[Math.floor(chance() * list.length)]!;
  // Mapped colours are names or web colours, far stronger than real paint.
  const painted = (colour: string) => (/^[0-9a-f]{6}$/i.test(colour) ? (linear(parseInt(colour, 16)).map((v, k) => v * 0.6 + plaster[0]![k]! * 0.3) as unknown as Colour) : undefined);
  // The air between the camera plane and the roof pales its colour, and the
  // sun brightens it.
  function fromAbove(colour: string) {
    const c = [0, 2, 4].map((k) => parseInt(colour.slice(k, k + 2), 16));
    const grey = c[0]! * 0.3 + c[1]! * 0.59 + c[2]! * 0.11;
    const [r, g, b] = c.map((v) => clamp(Math.round((grey + (v - grey) * 1.8) * 0.8), 0, 255)) as [number, number, number];
    return linear((r << 16) | (g << 8) | b);
  }
  function coatOf(kind: BuildingKind, old: boolean, large: boolean, chance: Dice) {
    if (kind === "industry" || large) return pick(chance, cladding);
    if (kind === "cathedral" || kind === "wall") return stone;
    if (kind === "tower") return pick(chance, [stone, plaster[0]!, plaster[6]!]);
    if (kind === "church") return pick(chance, [plaster[0]!, plaster[1]!, plaster[4]!]);
    return pick(chance, old ? oldPlaster : plaster);
  }
  const coverOf = (kind: BuildingKind, old: boolean, chance: Dice) => (kind === "industry" || kind === "shop" ? pick(chance, [sheet, slate, tiled[4]!]) : kind === "cathedral" ? copper : !old && chance() < 0.16 ? slate : pick(chance, tiled));
  function groundUnder(ring: Point[]) {
    let low = Infinity,
      high = -Infinity;
    for (const p of ring) {
      const { y } = mesher.groundAt(...p);
      [low, high] = [Math.min(low, y), Math.max(high, y)];
    }
    return { low, high };
  }
  // Whether a wall looks onto a road.
  function facing(strips: Strip[], x: number, z: number, nx: number, nz: number) {
    return strips.some((s) => {
      const a = clamp(along(s, x, z), 0, s.length);
      const [ex, ez] = [s.x + s.ux * a - x, s.z + s.uz * a - z];
      const gap = Math.hypot(ex, ez);
      return gap < s.half + 14 && ex * nx + ez * nz > gap * 0.6;
    });
  }
  // Shutters come in three colours, whichever is closest.
  function shutters(style: "shutter" | "louvre", trim?: string): Style {
    if (!trim) return style;
    const [r, g, b] = [0, 2, 4].map((k) => parseInt(trim.slice(k, k + 2), 16)) as [number, number, number];
    return b > g && b > r + 12 ? "azure" : r > g + 8 && g >= b ? "louvre" : g > r && g > b ? "shutter" : style;
  }
  const attic: Partial<Record<Style, Row>> = { old: "old", grand: "old", shutter: "shutter", louvre: "louvre", azure: "azure", modern: "modern", flats: "modern", band: "modern" };
  // Storeys inside a gable. Windows appear only where they fit.
  function attics(style: Style, from: number, to: number) {
    const out: { top: number; row: Row }[] = [];
    for (let y = from; y < to - 0.02; ) out.push({ top: (y = Math.min(to, y + 2.75)), row: attic[style] ?? "blank" });
    // The last piece is cut off, and so would be its window.
    if (out.length && (to - from) % 2.75 > 0.05) out.at(-1)!.row = "blank";
    return out;
  }

  // What a wall carries besides its windows. `eave` is the height of the roof
  // edge above it, if there is one.
  function dress(plan: WallPlan, placed: ReturnType<typeof facadeWall>, style: Style, front: boolean, eave: number | undefined, strips: Strip[], [ox, oz]: Point, chance: Dice, look?: { balconies?: boolean; trim?: Colour }) {
    const { p, q, floor, storeys, facade, base, coat } = plan;
    const length = placed.count * placed.wide;
    const clear = ([x, z]: Point) => !strike(strips, [x + ox, z + oz]);
    const lived = style !== "shed" && style !== "hall" && style !== "church" && style !== "tower" && style !== "cathedral" && style !== "wall";
    if (!lived || length < 1.2) return;
    // The plinth stops at doors and shop windows.
    if (!facade.shop) {
      const { door, wide, at } = placed;
      for (const [s, t] of door < 0 ? [[0, length]] : [[0, (door + 0.2) * wide], [(door + 0.8) * wide, length]]) ledge(at(s!), at(t!), floor - 0.3, floor + 0.42, 0.04, base, "none");
    }
    if ((style === "old" || style === "grand") && front) {
      const light = look?.trim ?? mixed(coat, plaster[1]!, 0.6);
      if (eave !== undefined) {
        ledge(p, q, eave - 0.34, eave - 0.16, 0.12, light, "below");
        ledge(p, q, eave - 0.16, eave, 0.24, light);
      }
      if (style === "grand" && storeys.length > 1) ledge(p, q, storeys[0]!.top - 0.1, storeys[0]!.top + 0.1, 0.09, light);
    }
    if (front && length > 8 && (look?.balconies ?? facade.upper === "flats")) details.balconies(plan, placed, clear, look?.balconies);
    // Awnings are a guess, so a house known from photos does without.
    if (front && facade.shop && chance() < 0.55 && !look) details.awning(plan, placed, clear);
  }
  const mixed = (a: Colour, b: Colour, t: number) => a.map((v, k) => v + (b[k]! - v) * t) as unknown as Colour;

  // The name above a shop window, as wide as the letters need.
  function nameOver({ name = "", fg, bg }: { name?: string; fg: string; bg: string }, p: Point, q: Point, length: number, top: number): PlacedBoard {
    const [nx, nz] = [(q[1] - p[1]) / length, -(q[0] - p[0]) / length];
    const w = Math.min(length * 0.92, 0.9 + name.length * 0.33);
    const m = mix(p, q, 0.5);
    return { at: [m[0] + nx * 0.09, top - 0.36, m[1] + nz * 0.09], faces: (Math.atan2(nx, -nz) * 180) / Math.PI, w, h: 0.62, text: name, fg, bg };
  }

  // Dormers, skylights and solar panels.
  function furnish(eaves: Eave[], style: Style, coat: Colour, cover: Colour, chance: Dice, known = false) {
    if (!attic[style]) return;
    // The survey has the large ones. On a house known from photos nothing else
    // is guessed, except in the old town, where dormers are the rule.
    const aged = style === "old" || style === "grand";
    const dormers = chance() < (aged ? 0.6 : 0.24) && (aged || !known);
    const gabled = chance() < 0.55;
    const solar = chance() < (aged ? 0.02 : 0.24) && !known;
    for (const { a, b, y, slope, run, within } of eaves) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 4.5 || slope < 0.25 || slope > 2.2) continue;
      const u: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const on = (s: number, up: number): Point => [a[0] + u[0] * s - u[1] * up, a[1] + u[1] * s + u[0] * up];
      const holds = (s: number, half: number, up: number, reach: number) => [[-half, up], [half, up], [-half, up + reach], [half, up + reach]].every(([t, v]) => s + t! > 0.4 && s + t! < length - 0.4 && within(on(s + t!, v!)));
      const reach = gabled ? 2.1 / slope : 1.45 / slope / 0.65;
      if (dormers && slope > 0.55 && 0.7 + reach < run) {
        const count = Math.floor((length - 1) / 3.1);
        for (let k = 0; k < count; k++) {
          const s = ((k + 0.5) / count) * length;
          if (holds(s, 0.9, 0.7, reach)) details.dormer(on(s, 0.7), u, y + 0.7 * slope, slope, gabled, style === "old" || style === "grand", coat, cover);
        }
        continue;
      }
      const steep = Math.hypot(1, slope);
      // South is where z grows.
      if (solar && -u[0] > 0.35 && run * steep > 3) {
        const high = Math.min(3.4, run * steep - 1.4);
        const columns = Math.floor(Math.min(length - 2, 11) / 2.1);
        const mid = (0.7 + high / 2) / steep;
        for (let k = 0; k < columns; k++) {
          const s = length / 2 + (k - (columns - 1) / 2) * 2.1;
          if (holds(s, 1.05, mid - high / 2 / steep, high / steep)) details.onRoof(on(s, mid), u, y + mid * slope, slope, 2.06, high, "solar", linear(0xffffff));
        }
        continue;
      }
      if (run * steep < 2.6) continue;
      const count = Math.floor(chance() * Math.min(4, length / 3.2));
      for (let k = 0; k < count; k++) {
        const s = ((k + 0.3 + chance() * 0.4) / count) * length;
        const mid = run * 0.45;
        if (holds(s, 0.4, mid - 0.6 / steep, 1.2 / steep)) details.onRoof(on(s, mid), u, y + mid * slope, slope, 0.8, 1.2, "skylight", linear(0xffffff));
      }
    }
  }
  // Low gutters keep clear of the road, where lorries pass.
  function gutter(a: Point, b: Point, y: number, strips: Strip[], [ox, oz]: Point) {
    if (strips.length) {
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
      for (let k = 0; k <= n; k++) {
        const [x, z] = [a[0] + ((b[0] - a[0]) * k) / n + ox, a[1] + ((b[1] - a[1]) * k) / n + oz];
        for (const s of strips) {
          const ahead = along(s, x, z);
          if (ahead > -0.2 && ahead < s.length + 0.2 && Math.abs(across(s, x, z)) < s.half + 0.2 && y < heightOn(s, ahead) + 4.8) return;
        }
      }
    }
    ledge(a, b, y - 0.1, y + 0.03, 0.11, zinc, "below");
  }

  // A measured building: exact walls and roof planes on the trainer's ground.
  function erectModel([ox, oz]: Point, packed: PackedBuilding, given: Point[], strips: Strip[], near: { dense: boolean }): "drawn" | "clipped" | "dropped" {
    const chance = diceFor(packed);
    const look = fronts?.houseAt(given);
    let model = unpackModel(packed[6]!);
    let outline = given;
    const whole = signedArea(given);
    // Measured walls are right and road widths are estimates, so a wall may
    // stand a little way into the asphalt. One that stands on a lane is cut
    // off, on the side that costs the least of the house.
    let clipped = false;
    const lanes = strips.filter((s) => !s.road.tunnel);
    const cutBy = (list: Strip[], slack: number, least: number) => {
      for (let turn = 0; turn < 12; turn++) {
        let worst: Strip | undefined,
          deepest = slack;
        for (const p of samples(outline, 1))
          for (const s of list) {
            const a = along(s, ...p);
            const depth = Math.min(s.half - Math.abs(across(s, ...p)), a, s.length - a);
            if (depth > deepest) [worst, deepest] = [s, depth];
          }
        if (!worst) return true;
        const s = worst;
        const sides = [(p: Point) => across(s, ...p) - s.half, (p: Point) => -across(s, ...p) - s.half, (p: Point) => -along(s, ...p), (p: Point) => along(s, ...p) - s.length];
        const cuts = sides.map((distance) => {
          const ring = keep(outline, distance, mix);
          return { distance, ring, size: ring.length ? signedArea(ring) : 0 };
        });
        const best = cuts.sort((a, b) => b.size - a.size)[0]!;
        if (best.size < whole * least || best.size < 4) return false;
        outline = tidy(best.ring, 0.02);
        model = splitModel(model, best.distance);
        clipped = true;
      }
      return false;
    };
    if (!cutBy(lanes, roadSlack, 0.35)) return "dropped";
    // Signs must be seen, but one in an odd place should not cost a house.
    const before = { model, outline, clipped };
    for (const v of viewsNear(outline)) if (!cutBy([v], 0.02, 0.9)) ({ model, outline, clipped } = before);

    const { low, high } = groundUnder(outline);
    const [, , , , colour, , [roofColour, , , , shared]] = packed as Required<PackedBuilding>;
    const floor = shared ? mesher.groundAt(shared[0] / 10, shared[1] / 10).y + 0.1 + shared[2] / 10 : low + Math.min((high - low) * 0.5, 0.8) + 0.1;
    const base = Math.min(low, floor) - 0.8;
    const lift = ([x, y, z]: Xyz): Xyz => [x - ox, y < 0.15 ? base : floor + y, z - oz];
    const planes = model.roofs.flatMap((r) => roofPlane(r.map(([x, y, z]): Xyz => [x - ox, floor + y, z - oz])) ?? []);
    if (!planes.length) return "dropped";
    const local = outline.map(([x, z]): Point => [x - ox, z - oz]);
    const within = (p: Point) => inside(local, p);
    const shapes = model.walls.flatMap((w) => wallPlan(w.map(lift), within) ?? []);

    // How high the walls are, weighed by their length.
    const top = Math.max(...planes.flatMap((r) => r.corners.map((p) => p[1]))) - floor;
    const heights = shapes.filter((w) => w.length > 2 && w.low < floor + 0.3).map((w) => ({ h: ends(w) - floor, length: w.length })).sort((a, b) => a.h - b.h);
    let half = heights.reduce((n, w) => n + w.length, 0) / 2;
    const tall = Math.max(1.8, Math.min(top, heights.find((w) => (half -= w.length) <= 0)?.h ?? top));

    const size = signedArea(outline);
    const box = boxAround(outline);
    let kind: BuildingKind = buildingKinds[packed[0] - 1] ?? "house";
    if (kind === "house" && (size < 38 || tall < 2.1)) kind = "shed";
    if (kind === "house" && size > 900 && !near.dense && (box?.width ?? 0) > 18) kind = "industry";
    if (kind === "house" && size > 260 && tall > 7.5 && !near.dense) kind = "flats";
    // The survey calls every place of work the same. In a town it is no barn.
    if (kind === "industry" && near.dense && tall > 6) kind = "shop";
    const old = near.dense && kind !== "industry" && kind !== "shed";
    const guess = Math.max(1, Math.round((tall - 0.6) / (old ? 3.3 : 2.85)));
    const usual = styleOf(kind, old, size, guess, chance());
    const style = !look?.style ? usual : look.style === "blank" ? "wall" : look.style === "shutter" || look.style === "louvre" ? shutters(look.style, look.trim) : look.style;
    // A small hall is a barn, with plaster or boards instead of metal.
    const barn = kind === "industry" && size < 450;
    const invented = painted(colour) ?? (barn ? pick(chance, [plaster[0]!, plaster[1]!, planks, planks]) : coatOf(kind, old, usual === "hall", chance));
    const coat = look?.wall ? paint(look.wall) : invented;
    const upper = look?.upper ? paint(look.upper) : undefined;
    const lower = look?.base ? paint(look.base) : shade(coat, 0.62);
    const trim = look?.trim ? paint(look.trim) : undefined;
    const cover = look?.roof ? paint(look.roof) : roofColour ? fromAbove(roofColour) : coverOf(kind, old, chance);
    const trade = look?.trade === false ? false : kind === "shop" || !!look?.shop || trading(outline) || (old && guess > 1 && chance() < 0.25 && !look);

    // Heights of the next house at a point, from its own ground.
    const next = (p: Point) => {
      let most = 0;
      for (const b of measuredAt([p[0] + ox, p[1] + oz])) if (b !== packed) most = Math.max(most, b[2] / 10);
      return most;
    };

    const [first, other] = old ? [3.7, 3.2] : style === "office" ? [3.7, 3.5] : [3, 2.8];
    const tower = kind === "church" && tall > 14 && (box?.width ?? 99) < 11;
    const single = style === "hall" || style === "shed" || style === "church" || style === "tower" || style === "cathedral" || style === "wall";
    const floors = single ? { storeys: 1, first: tall, other: 0 } : look?.storeys ? exactStoreys(tall, look.storeys, trade ? Math.max(first, 3.6) : first) : storeysFor(tall, trade ? Math.max(first, 3.6) : first, other, packed[1]);
    let sign: { board: PlacedBoard; length: number } | undefined;
    const [i, j] = [Math.round(ox / tileSize), Math.round(oz / tileSize)];
    for (const w of shapes) {
      const [nx, nz] = [(w.q[1] - w.p[1]) / w.length, -(w.q[0] - w.p[0]) / w.length];
      const m = mix(w.p, w.q, 0.5);
      const hidden = Math.max(next([m[0] + nx * 0.4, m[1] + nz * 0.4]), within([m[0] + nx * 0.3, m[1] + nz * 0.3]) ? Infinity : 0);
      const front = !hidden && w.length > 2 && w.low < floor + 0.5 && facing(strips, m[0] + ox, m[1] + oz, nx, nz);
      const facade = facadeOf(style, kind, trade, front, w.length, size);
      const seen = fronts?.photoOf(i, j, [w.p[0] + ox, w.p[1] + oz], [w.q[0] + ox, w.q[1] + oz]);
      const levels: { top: number; row: Row }[] = [];
      if (tower) levels.push({ top: floor + tall - 6, row: "blank" }, { top: floor + tall, row: "church" });
      else {
        // Shop windows do not grow with a high hall.
        const shop = facade.shop && single && tall > 5 ? 4 : 0;
        if (shop) levels.push({ top: floor + shop, row: "shopfront" });
        for (let n = 0; n < floors.storeys; n++) levels.push({ top: floor + floors.first + n * floors.other, row: shop ? "blank" : n ? facade.upper : facade.ground });
      }
      const left = floor + tall - levels.at(-1)!.top;
      if (left > 0.3 || single) levels.push({ top: floor + tall, row: "blank" });
      else levels.at(-1)!.top = floor + tall;
      const list = levels.filter((l, i) => !i || l.top > levels[i - 1]!.top + 0.01).map((l) => (l.top - 1.2 < floor + hidden ? { ...l, row: "blank" as Row } : l));
      list.push(...attics(style, floor + tall, w.top));
      for (const [from, to, above] of openings(w.p, w.q, w.length, strips, [ox, oz], base)) {
        const simple = w.corners.length === 4 && w.low === base && Math.abs(ends(w) - w.top) < 0.05 && Math.abs(w.top - floor - tall) < 0.06;
        const [a, b] = [mix(w.p, w.q, from), mix(w.p, w.q, to)];
        const cutAt = [from * w.length, to * w.length] as const;
        let corners: (readonly [number, number])[] = w.corners;
        const between = (c: readonly [number, number], d: readonly [number, number], t: number) => [c[0] + (d[0] - c[0]) * t, c[1] + (d[1] - c[1]) * t] as const;
        if (from > 0) corners = keep(corners, (c) => c[0] - cutAt[0], between);
        if (to < 1) corners = keep(corners, (c) => cutAt[1] - c[0], between);
        if (above !== undefined) corners = keep(corners, (c) => c[1] - above, between);
        if (corners.length < 3 || cutAt[1] - cutAt[0] < 0.05) continue;
        const shape = simple && above === undefined ? undefined : corners.map((c) => [c[0] - cutAt[0], c[1]] as const);
        const plan: WallPlan = { p: a, q: b, shape, low: base, floor, storeys: shape ? list : list.filter((l) => l.top < floor + tall + 0.01), facade, coat, upper, base: lower, dice: chance };
        if (seen) {
          const at = (t: number) => seen.u[0] + (seen.u[1] - seen.u[0]) * t;
          details.photoWall(plan, { ...seen, u: [at(from), at(to)] });
          continue;
        }
        const placed = facadeWall(plan);
        if (front && facade.shop && look?.shop?.name && above === undefined && w.length > Math.max(2.5, sign?.length ?? 0)) sign = { length: w.length, board: nameOver(look.shop, w.p, w.q, w.length, Math.min(list[0]!.top, floor + 4)) };
        if (above === undefined && w.low < floor + 0.5 && !hidden) dress(plan, placed, style, front, simple ? floor + tall : undefined, strips, [ox, oz], chance, look && { ...look, trim });
      }
    }
    if (sign) boards.push(sign.board);

    // Roof planes, a little larger than the walls.
    const eaves: Eave[] = [];
    let ridge: { a: Point; b: Point; y: number; inner: Point } | undefined;
    planes.forEach((roof, i) => {
      const flat = roof.slope < 0.09;
      const open = (p: Point, y: number) => !planes.some((r, k) => k !== i && inside(r.ring, p)) && !strikes(strips, p) && next(p) < y - floor - 0.4;
      const small = kind === "shed" || kind === "wall" || tall < 3;
      const { kinds, wide } = eavesOf(roof, open, flat ? { eaves: 0, verge: 0 } : small ? { eaves: 0.25, verge: 0.15 } : { eaves: 0.45, verge: 0.22 });
      const { ring, corners, normal } = roof;
      if (flat) {
        details.flat(corners, normal, gravel);
        // A strip of metal covers the top of the walls.
        ring.forEach((p, k) => {
          const q = ring[(k + 1) % ring.length]!;
          if (kinds[k] !== "none" && Math.abs(corners[k]![1] - corners[(k + 1) % ring.length]![1]) < 0.1) ledge(p, q, corners[k]![1] - 0.2, corners[k]![1] + 0.04, 0.05, zinc, "above");
        });
        return;
      }
      const sound = !crossesItself(wide) && signedArea(wide) > signedArea(ring);
      const shape = sound ? wide : ring;
      // The lowest side carries the gutter, and the tiles run up from it.
      let lowest = 0,
        longest = 0;
      ring.forEach((p, k) => {
        const n = (k + 1) % ring.length;
        const length = Math.hypot(ring[n]![0] - p[0], ring[n]![1] - p[1]);
        if (kinds[k] !== "eaves") return;
        if (sound && length > 0.6) gutter(shape[k]!, shape[n]!, Math.min(roof.at(shape[k]!), roof.at(shape[n]!)), strips, [ox, oz]);
        if (length > longest) [lowest, longest] = [k, length];
      });
      const [a, b] = [ring[lowest]!, ring[(lowest + 1) % ring.length]!];
      // Without eaves, any level line will do.
      const line: Point = longest ? b : [a[0] - roof.rise[1], a[1] + roof.rise[0]];
      details.plane(shape.map((p): Xyz => [p[0], roof.at(p), p[1]]), normal, longest ? a : line, longest ? b : a, cover);
      if (longest) {
        const u: Point = [(b[0] - a[0]) / longest, (b[1] - a[1]) / longest];
        const run = Math.max(...ring.map((p) => (p[0] - a[0]) * -u[1] + (p[1] - a[1]) * u[0]));
        eaves.push({ a, b, y: roof.at(a), slope: roof.slope, run, within: (p) => inside(ring, p) });
      }
      corners.forEach((p, k) => {
        const q = corners[(k + 1) % corners.length]!;
        if (Math.abs(p[1] - q[1]) > 0.2 || Math.hypot(q[0] - p[0], q[2] - p[2]) < 2.5 || p[1] < floor + top - 0.3) return;
        ridge = { a: [p[0], p[2]], b: [q[0], q[2]], y: p[1], inner: centroid(ring) };
      });
    });
    furnish(eaves, style, coat, cover, chance, !!look);
    if (ridge && attic[style] && size > 55 && chance() < 0.85) {
      const { a, b, y, inner } = ridge;
      const m = mix(a, b, 0.2 + chance() * 0.6);
      const d = Math.hypot(inner[0] - m[0], inner[1] - m[1]) || 1;
      details.chimney([m[0] + ((inner[0] - m[0]) / d) * 0.5, m[1] + ((inner[1] - m[1]) / d) * 0.5], [b[0] - a[0], b[1] - a[1]], y, shade(tiled[4]!, 0.9), 0.35 + chance() * 0.25);
    }
    return clipped ? "clipped" : "drawn";

    function strikes(list: Strip[], p: Point) {
      const [x, z] = [p[0] + ox, p[1] + oz];
      return tall < 4.5 && list.some((s) => Math.abs(across(s, x, z)) < s.half && along(s, x, z) > 0 && along(s, x, z) < s.length);
    }
  }

  // Splits a side where a passage runs through. The part above it starts
  // higher up.
  function openings(p: Point, q: Point, length: number, strips: Strip[], [ox, oz]: Point, low: number) {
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
      const lid = heightOn(s, along(s, px + (qx - px) * from, pz + (qz - pz) * from)) + 4.95;
      if (lid > low) holes.push([from, to, lid]);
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

  function erect([ox, oz]: Point, packed: PackedBuilding, world: Point[], strips: Strip[], near: { dense: boolean; levels: number }, towers: Point[]) {
    const chance = diceFor(packed);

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
    const { low, high } = groundUnder(world);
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
      wall: 1,
    }[kind];
    const lived = kind === "house" || kind === "flats";
    let storeys = packed[1] || Math.max(1, Math.round(lived && usual && size > 50 ? (guess + usual) / 2 : guess));
    let [first, other] = { house: [3, 2.8], flats: [3, 2.85], shop: [storeys > 1 ? 3.8 : 5.4, 3.2], public: [3.6, 3.5], industry: [clamp(4.5 + Math.sqrt(size) * 0.07, 5, 9.5), 3.6], shed: [2.55, 2.6], church: [clamp(box.width * 0.62, 4.5, 15), 0], cathedral: [20, 0], tower: [3.6, 3.6], wall: [1, 1] }[kind] as [number, number];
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

    const style = styleOf(kind, old, size, storeys, chance());
    const coat = painted(packed[4]) ?? coatOf(kind, old, style === "hall", chance);
    const cover = coverOf(kind, old, chance);
    const trade = kind === "shop" || trading(world) || (old && storeys > 1 && chance() < 0.3);

    const passed = new Set<number>();
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length]!;
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (length < 0.03) return;
      const front = length > 2 && facing(strips, (p[0] + q[0]) / 2 + ox, (p[1] + q[1]) / 2 + oz, (q[1] - p[1]) / length, -(q[0] - p[0]) / length);
      const facade = facadeOf(style, kind, trade, front, length, size);
      const levels = Array.from({ length: storeys }, (_, n) => ({ top: floor + (n ? first + n * other : first), row: n ? facade.upper : facade.ground }));
      if (facade.shop && first > 5) levels.unshift({ top: floor + 4, row: "shopfront" }), (levels[1]!.row = "blank");
      for (const [from, to, above] of openings(p, q, length, strips, [ox, oz], low - 0.8)) {
        const [a, b] = [mix(p, q, from), mix(p, q, to)];
        const wide = length * (to - from);
        const shape = above === undefined ? undefined : ([[0, above], [wide, above], [wide, floor + tall], [0, floor + tall]] as const).map((c) => c);
        if (above !== undefined) passed.add(i);
        if (above !== undefined && above > floor + tall - 0.05) continue;
        const plan: WallPlan = { p: a, q: b, shape, low: low - 0.8, floor, storeys: levels, facade, coat, base: shade(coat, 0.62), dice: chance };
        const placed = facadeWall(plan);
        if (!shape) dress(plan, placed, style, front, floor + tall, strips, [ox, oz], chance);
      }
    });
    const eave = floor + tall;
    const eaves: Eave[] = [];
    const top = kind === "cathedral" ? cathedral() : cap(ring, box.corners, roof, eave, slope, rise);
    furnish(eaves, style, coat, cover, chance);
    if (kind === "church") steeple();
    else if (lived && !old ? size > 60 && roof !== "flat" : old && roof !== "flat") stack(top);

    // Returns the height of the ridge.
    function cap(shape: Point[], corners: Point[], form: string, y: number, slope: number, rise: number, colour = cover): number {
      const main = shape === ring;
      if (form === "gabled") {
        const [a, b, c, d] = shape.length === 4 && !twisted(shape) ? longSideFirst(shape) : (corners as [Point, Point, Point, Point]);
        const [r, s] = [mix(d, a, 0.5), mix(b, c, 0.5)];
        const at = ([x, z]: Point, h: number): Xyz => [x, h, z];
        const verge = main && kind !== "shed" ? 0.2 : 0.08;
        const edge = (p: Point, ridge: Point) => {
          const half = Math.hypot(p[0] - ridge[0], p[1] - ridge[1]) || 1;
          const over = Math.min(0.45, half * 0.2);
          return at(mix(ridge, p, 1 + over / half), y - (rise * over) / half);
        };
        const peak = y + rise;
        for (const [e, f, g, h] of [[a, b, s, r], [c, d, r, s]] as const) {
          const [m, n] = [edge(e, h), edge(f, g)];
          // The verge reaches over the gable walls as well.
          const w = Math.hypot(f[0] - e[0], f[1] - e[1]) || 1;
          const [vx, vz] = [((f[0] - e[0]) / w) * verge, ((f[1] - e[1]) / w) * verge];
          const [m1, n1]: [Xyz, Xyz] = [[m[0] - vx, m[1], m[2] - vz], [n[0] + vx, n[1], n[2] + vz]];
          slab([m1, n1, [g[0] + vx, peak, g[1] + vz], [h[0] - vx, peak, h[1] - vz]], e, f, colour);
          if (!main) continue;
          gutter([m1[0], m1[2]], [n1[0], n1[2]], m[1], strips, [ox, oz]);
          const run = Math.hypot(h[0] - e[0], h[1] - e[1]);
          eaves.push({ a: e, b: f, y, slope: rise / (run || 1), run, within: () => true });
        }
        for (const [p, q, m] of [[b, c, s], [d, a, r]] as const) {
          const w = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          const normal: Xyz = [(q[1] - p[1]) / w, 0, -(q[0] - p[0]) / w];
          if (!main) {
            face(walls, [at(p, y), at(q, y), at(m, peak)], normal, () => plain, coat);
            continue;
          }
          const facade = { ...facadeOf(style, kind, false, false, w, size), door: false };
          const shape = [[0, y], [w, y], [w / 2, peak]] as const;
          facadeWall({ p, q, shape: [...shape], low: y, floor: y, storeys: attics(style, y, peak), facade, coat, base: coat, dice: chance });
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
        // The same slope goes on past the walls.
        const over = kind === "shed" ? 0.2 : 0.4;
        const wide = main && h.faces.length ? offset(shape, () => over) : [];
        if (wide.length && !crossesItself(wide))
          shape.forEach((p, i) => {
            const n = (i + 1) % shape.length;
            const [q, e, f] = [shape[n]!, wide[i]!, wide[n]!];
            const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
            // Short sides may turn over between two sharp corners.
            if ((f[0] - e[0]) * (q[0] - p[0]) + (f[1] - e[1]) * (q[1] - p[1]) <= 0) return;
            slab([[e[0], y - over * slope, e[1]], [f[0], y - over * slope, f[1]], [q[0], y, q[1]], [p[0], y, p[1]]], p, q, colour);
            if (length > 0.6) gutter(e, f, y - over * slope, strips, [ox, oz]);
            const u: Point = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
            // Both ends lean in on a hipped roof.
            const within = ([x, z]: Point) => {
              const s = (x - p[0]) * u[0] + (z - p[1]) * u[1],
                t = (x - p[0]) * -u[1] + (z - p[1]) * u[0];
              return s > t + 0.2 && s < length - t - 0.2 && inside(shape, [x, z]);
            };
            eaves.push({ a: p, b: q, y, slope, run: h.depth, within });
          });
        for (const { a, b, c, d, from, to } of h.faces)
          slab([[a[0], y + from * slope, a[1]], [b[0], y + from * slope, b[1]], [c[0], y + to * slope, c[1]], [d[0], y + to * slope, d[1]]], a, b, colour);
        if (h.faces.length) {
          if (h.rest.length > 2) lid(h.rest, y + h.depth * slope, roofs, shade(colour, 0.9));
          return y + h.depth * slope;
        }
      }
      lid(shape, y, walls, gravel);
      if (main && kind !== "shed") shape.forEach((p, i) => (passed.has(i) && tall < 5.5) || ledge(p, shape[(i + 1) % shape.length]!, y - 0.2, y + 0.04, 0.05, zinc, "above"));
      return y;
    }
    function stack(top: number) {
      if (chance() < 0.3) return;
      const [a, b, c, d] = box!.corners as [Point, Point, Point, Point];
      const t = 0.2 + chance() * 0.6;
      const m = mix(mix(a, b, t), mix(d, c, t), 0.42);
      if (inside(ring, m)) details.chimney(m, [b[0] - a[0], b[1] - a[1]], top, shade(tiled[4]!, 0.9), 0.35 + chance() * 0.25);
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
