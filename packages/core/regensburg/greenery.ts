import { clamp, mapPoint } from "../algorithms/roads/geometry.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import { edgeKinds, treeCorrection } from "./fronts.ts";
import { tileSize } from "./roadMesh.ts";
import { heightOn } from "./surface.ts";
import { unpackLine, type SurroundingsSource } from "./surroundings.ts";
import { waterLevel } from "./terrain.ts";
import { unpackTrees, type MeasuredTree } from "./trees.ts";

// Per metre of tree height: where the crown begins, and its radius. The
// models are built to these proportions, so clearances can be checked here.
export const treeShapes = {
  round: { clear: 0.26, radius: 0.33 },
  tall: { clear: 0.42, radius: 0.25 },
  conifer: { clear: 0.12, radius: 0.19 },
  // Few triangles, for places that no driver sees up close.
  simple: { clear: 0.2, radius: 0.25 },
  // Leaves down to the ground. The second one is for bushes out of sight.
  bush: { clear: 0, radius: 0.5 },
  shrub: { clear: 0, radius: 0.5 },
} as const;
export type TreeShape = keyof typeof treeShapes;
export type Tree = {
  p: Point;
  y: number;
  height: number;
  base: number; // Where the crown begins, above y.
  radius: number;
  yaw: number;
  shape: TreeShape;
  tone: number; // 0 to 1, picks the tint.
  colour?: string; // Seen from above, instead of the tone.
  origin: "single" | "row" | "wood" | "measured";
};
export const wallKinds = ["wall", "hedge", "city"] as const;
export type WallPiece = {
  kind: (typeof wallKinds)[number] | (typeof edgeKinds)[number];
  colour?: string; // As seen in a photo, instead of the usual one.
  a: Point;
  b: Point;
  ya: number;
  yb: number;
  ha: number; // Heights of both ends.
  hb: number;
  first: boolean; // Nothing continues the wall before or after this piece.
  last: boolean;
};
export type Reason = "road" | "bridge" | "path" | "building" | "water";

export const headroom = 4.5;
const rowSpacing = 9;
const woodSpacing = 6.5;
// Trees this close to the edge of a wood or to a road form its visible face.
const face = 13;
const roadView = 22;
// Measured trees are fewer and stand in gardens, where more of them are seen.
const gardenView = 32;

// Always the same number for the same place.
export function hash(x: number, z: number, salt = 0) {
  let n = Math.imul(Math.round(x * 10), 374761393) + Math.imul(Math.round(z * 10), 668265263) + Math.imul(salt + 1, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1103515245);
  n = Math.imul(n ^ (n >>> 16), 1911520717);
  return ((n ^ (n >>> 15)) >>> 0) / 2 ** 32;
}

type Box = [x0: number, z0: number, x1: number, z1: number];
// Things by square cell, found again from any point within the given reach.
function createGrid<A>(size: number) {
  const cells = new Map<number, A[]>();
  const none: A[] = [];
  const key = (u: number, v: number) => (u + 5000) * 10007 + v + 5000;
  return {
    add(item: A, [x0, z0, x1, z1]: Box, reach = 0) {
      for (let u = Math.floor((x0 - reach) / size); u <= Math.floor((x1 + reach) / size); u++)
        for (let v = Math.floor((z0 - reach) / size); v <= Math.floor((z1 + reach) / size); v++) {
          const list = cells.get(key(u, v));
          if (list) list.push(item);
          else cells.set(key(u, v), [item]);
        }
    },
    at: (x: number, z: number) => cells.get(key(Math.floor(x / size), Math.floor(z / size))) ?? none,
  };
}
function packedBox(packed: number[]): Box {
  let [x, z] = [packed[0]!, packed[1]!];
  let [x0, z0, x1, z1] = [x, z, x, z];
  for (let i = 2; i < packed.length; i += 2) {
    x += packed[i]!;
    z += packed[i + 1]!;
    if (x < x0) x0 = x;
    else if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    else if (z > z1) z1 = z;
  }
  return [x0 / 10, z0 / 10, x1 / 10, z1 / 10];
}
const pointBox = (a: Point, b: Point): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
function gapTo(x: number, z: number, a: Point, b: Point) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}
// One crossing of the ray towards +x.
const crosses = (x: number, z: number, a: Point, b: Point) => a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);

/** Kerb, cycle track and pavement drawn as part of a street, in metres. */
export function streetSide(road: Road, side: number) {
  if (road.setting !== "urban") return road.kind === "motorway" || road.kind === "trunk" ? 3.4 : 0.8;
  if (road.kind === "living_street" || road.kind === "service") return 0.2;
  // The inside of a ring.
  if (road.roundabout && side < 0) return 0.2;
  const tagged = road.profile?.sides;
  const own = tagged?.filter((s) => Math.sign(s.offset) === side) ?? [];
  const width = own.reduce((n, s) => n + s.width, 0.23);
  const assumed = !road.beside?.[side > 0 ? "right" : "left"] && (!tagged || (!own.length && !tagged.some((s) => s.kind === "sidewalk")));
  return width + (assumed ? 1.8 : 0);
}

// Trees, hedges and walls exactly where OpenStreetMap or the survey has them,
// moved or left out only where they would stand on something that is drawn
// wider than real.
export function createGreeneryPlan(map: Regensburg, source: SurroundingsSource) {
  const { surface, mesher, net, terrain, city } = map;

  // Only boxes at first. Outlines are unpacked when a tile needs them.
  const open = new Map<number[], Point[]>();
  const line = (packed: number[]) => {
    let points = open.get(packed);
    if (!points) open.set(packed, (points = unpackLine(packed)));
    return points;
  };
  function index<A>(items: A[], packed: (item: A) => number[], reach: number) {
    const grid = createGrid<A>(tileSize);
    for (const item of items) if (packed(item).length > 3) grid.add(item, packedBox(packed(item)), reach);
    return grid;
  }
  const buildings = index(source.buildings, (b) => b[5], 8);
  const woods = index(source.woods, (w) => w, 0);
  const rows = index(source.rows, (r) => r, 10);
  type Barrier = { kind: WallPiece["kind"]; line: number[]; height?: number; colour?: string };
  const foot = (p: Point, seen: boolean) => (seen ? mesher.footing(...p) : mesher.groundAt(...p).y);
  const barriers: Barrier[] = source.walls.map(([code, line]) => ({ kind: wallKinds[code] ?? "wall", line }));
  for (const [code, height, colour, line] of source.fronts?.edges ?? []) barriers.push({ kind: edgeKinds[code] ?? "wall", line, height: height / 10, colour });
  const walls = index(barriers, (w) => w.line, 0);
  const correct = treeCorrection(source.fronts);
  const singles = createGrid<Point>(tileSize);
  for (const p of source.trees) singles.add(p, [p[0], p[1], p[0], p[1]], 10);
  const measured = new Map((source.measured?.tiles ?? []).map(([i, j, packed]) => [i + ":" + j, packed]));
  const colours = source.measured?.colours ?? [];
  // Signs must stay readable, although their drawn place is not exact.
  const signs = createGrid<Point>(20);
  if (measured.size) for (const p of map.traffic.signs.map(mapPoint)) signs.add(p, [...p, ...p], 8);
  type Piece = { a: Point; b: Point; half: number };
  const paths = createGrid<Piece>(tileSize);
  for (const path of city.paths ?? [])
    for (let i = 1; i < path.points.length; i++) {
      const [a, b] = [path.points[i - 1]!, path.points[i]!];
      paths.add({ a, b, half: path.width / 2 }, pointBox(a, b), 10);
    }

  // The nearest carriageway, and how far its pavement leaves free ground.
  function roadside(x: number, z: number) {
    let gap = Infinity,
      free = Infinity,
      room = Infinity, // Underside of a bridge above.
      deck = Infinity, // Distance from the side of the nearest bridge.
      road: Road | undefined,
      height = -Infinity, // Highest carriageway a crown could reach.
      tx = 0,
      tz = 0;
    for (const s of surface.near(x, z)) {
      if (s.road.tunnel) continue;
      const [dx, dz] = [x - s.x, z - s.z];
      const ahead = clamp(dx * s.ux + dz * s.uz, 0, s.length);
      const [ex, ez] = [dx - ahead * s.ux, dz - ahead * s.uz];
      const away = Math.hypot(ex, ez);
      const d = away - s.half;
      if (s.road.bridge) {
        deck = Math.min(deck, d - 1.6);
        if (d < 2) room = Math.min(room, heightOn(s, ahead) - 1);
        continue;
      }
      if (d < gap) {
        [gap, road] = [d, s.road];
        [tx, tz] = away ? [-ex / away, -ez / away] : [0, 0];
      }
      if (d > 8) continue;
      free = Math.min(free, d - streetSide(s.road, dx * -s.uz + dz * s.ux > 0 ? 1 : -1));
      height = Math.max(height, heightOn(s, ahead));
    }
    return { gap, free, room, deck, road, height, tx, tz };
  }

  // Everything that can be in the way within one tile.
  function site(i: number, j: number) {
    const [x, z] = [(i + 0.5) * tileSize, (j + 0.5) * tileSize];
    const houses = createGrid<Point[]>(20),
      ways = createGrid<Piece>(20);
    for (const b of buildings.at(x, z)) houses.add(line(b[5]), packedBox(b[5]), 6);
    for (const p of paths.at(x, z)) ways.add(p, pointBox(p.a, p.b), p.half + 4);
    return {
      // Negative inside.
      house(x: number, z: number) {
        let best = 6;
        for (const ring of houses.at(x, z)) {
          let inside = false;
          for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
            const [a, b] = [ring[l]!, ring[k]!];
            if (crosses(x, z, a, b)) inside = !inside;
            const d = gapTo(x, z, a, b);
            if (d < best) best = d;
          }
          if (inside) return -1;
        }
        return best;
      },
      path(x: number, z: number) {
        let best = 4;
        for (const p of ways.at(x, z)) best = Math.min(best, gapTo(x, z, p.a, p.b) - p.half);
        return best;
      },
    };
  }
  type Site = ReturnType<typeof site>;

  function wet(x: number, z: number, y: number) {
    if (waterLevel(terrain, [x, z]) !== undefined) return true;
    // The water is drawn a little beyond its last sample.
    for (const [a, b] of [[7, 0], [-7, 0], [0, 7], [0, -7]] as const) {
      const level = waterLevel(terrain, [x + a, z + b]);
      if (level !== undefined && y < level + 0.2) return true;
    }
    return false;
  }
  // Why nothing can stand here, or the surroundings of the free place.
  function inspect(at: Site, x: number, z: number, margin: number) {
    const side = roadside(x, z);
    if (side.free < margin) return "road";
    if (side.gap < 14) {
      // Corners and tapers are wider than the road itself.
      const reach = Math.max(margin, side.gap - side.free + margin);
      if (net.paved!([x, z], side.road) || net.paved!([x + side.tx * reach, z + side.tz * reach], side.road)) return "road";
    }
    const path = at.path(x, z);
    if (path < margin) return "path";
    const house = at.house(x, z);
    if (house < margin) return "building";
    const { y } = mesher.groundAt(x, z);
    if (side.deck < margin + 1.3) return "bridge";
    if (wet(x, z, y)) return "water";
    return { ...side, y, path, house };
  }

  function plant(p: Point, seed: Point, origin: Tree["origin"], found: Exclude<ReturnType<typeof inspect>, string>, dense: boolean): Tree {
    const r = (salt: number) => hash(...seed, salt);
    let shape: TreeShape = origin === "wood" ? (r(1) < 0.3 ? "conifer" : r(1) < 0.72 ? "round" : "tall") : r(1) < 0.62 ? "round" : "tall";
    let height = origin === "wood" ? 13 + 8 * r(2) : origin === "row" ? 10 + 3.5 * r(2) : 8 + 5.5 * r(2) ** 1.3;
    if (origin === "wood" && !dense) shape = "simple";
    // Lopped high above traffic and signs, as real street trees are.
    const spread = height * treeShapes[shape].radius;
    if (shape !== "simple" && (found.gap < spread + 2 || (found.path < spread && height * treeShapes[shape].clear < 2.4))) {
      shape = "tall";
      height = Math.max(height, (headroom + 0.3 + Math.max(0, found.height - found.y)) / treeShapes.tall.clear);
    }
    const radius = height * treeShapes[shape].radius * (0.88 + 0.24 * r(3));
    return { p, y: found.y, height, base: height * treeShapes[shape].clear, radius: Math.min(radius, Math.max(1.3, found.house + 0.4), Math.max(1.3, found.deck)), yaw: r(4) * 2 * Math.PI, shape, tone: r(5), origin };
  }

  function sapling(p: Point, found: { y: number }): Tree {
    const height = 3 + 2.6 * hash(...p, 2);
    return { p, y: found.y - 0.26 * height, height, base: height * treeShapes.simple.clear, radius: 2.1, yaw: hash(...p, 4) * 2 * Math.PI, shape: "simple", tone: hash(...p, 5), origin: "wood" };
  }

  // As high and wide as measured, but never in the way of traffic. The real
  // tree is lopped there too, only the streets are drawn a little wider.
  function shapeMeasured(t: MeasuredTree, p: Point, found: Exclude<ReturnType<typeof inspect>, string>, grouped: boolean): Tree | undefined {
    let { height, radius } = t;
    const r = (salt: number) => hash(t.x, t.z, salt);
    const seen = Math.min(found.gap, found.deck) < gardenView;
    const place = { p, y: found.y, yaw: r(4) * 2 * Math.PI, tone: r(5), colour: colours[t.colour], origin: "measured" as const };
    if (found.house < 6) radius = Math.min(radius, Math.max(1, found.house + 0.7));
    radius = Math.min(radius, 7.5, found.deck);
    const sign = Math.min(...signs.at(...p).map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])), Infinity);
    if (t.kind === "bush") {
      radius = Math.min(radius, found.free + 0.1, found.path + 0.1, sign - 0.5);
      if (radius < 0.35) return;
      // Low enough at the pavement to look over it to the signs.
      if (found.free < radius + 1.2) height = Math.min(height, 1.9);
      return { ...place, height, base: 0, radius, shape: seen ? "bush" : "shrub" };
    }
    // At the edge of a wood the leaves reach the ground, a tree on its own
    // shows its trunk.
    const lowest = grouped ? 0.02 + 0.05 * r(1) : 0.12 + 0.1 * r(1);
    let base = t.kind === "conifer" ? 0.3 + 0.05 * height : clamp(height * lowest, 0.2, 3.5);
    const clearance = (over: number) => {
      const enough = height - over > Math.max(1.4, height * 0.3);
      if (enough) base = Math.max(base, over);
      return enough;
    };
    if (found.gap < radius + 1.5 && !clearance(headroom + 0.3 + Math.max(0, found.height - found.y))) radius = Math.min(radius, found.gap - 0.05);
    // People walk beside the street in town, but not on the verge of a B road.
    const walk = found.road?.setting === "urban" ? Math.min(found.free, found.path) : found.path;
    if (walk < radius && !clearance(2.4)) radius = Math.min(radius, Math.max(0.4, walk));
    if (sign < radius + 0.6 && !clearance(3.4)) radius = Math.min(radius, sign - 0.5);
    // Lopped from below, a wide crown would look like an umbrella.
    if (t.kind === "leafy") radius = Math.min(radius, (height - base) / 1.6);
    // A conifer in a front garden is clipped at the fence, not cut to a mushroom.
    if (t.kind === "conifer" && base > height * 0.22 && found.gap > 0.8) [base, radius] = [Math.min(base, 0.5), Math.min(radius, Math.max(1.1, found.gap - 0.05, walk))];
    if (radius < 0.4) return;
    const slim = height / radius;
    const shape: TreeShape = t.kind === "conifer" ? "conifer" : !seen ? "simple" : slim > 3.6 ? "tall" : "round";
    return { ...place, height, base, radius, shape };
  }

  function along(points: Point[], spacing: number, visit: (p: Point) => void) {
    let left = spacing / 2;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (; left < length; left += spacing) visit([a[0] + ((b[0] - a[0]) * left) / length, a[1] + ((b[1] - a[1]) * left) / length]);
      left -= length;
    }
  }

  function build(i: number, j: number) {
    const [x0, z0] = [i * tileSize, j * tileSize];
    const centre: Point = [x0 + tileSize / 2, z0 + tileSize / 2];
    const mine = (p: Point) => Math.floor(p[0] / tileSize) === i && Math.floor(p[1] / tileSize) === j;
    const at = site(i, j);
    const trees: Tree[] = [];
    const dropped: Record<Reason, number> = { road: 0, bridge: 0, path: 0, building: 0, water: 0 };
    let moved = 0;
    const walls = buildWalls(i, j, at, mine);
    const packed = measured.get(i + ":" + j);
    if (packed) {
      const taken = createGrid<Point>(20);
      const all = createGrid<MeasuredTree>(20);
      const plants = unpackTrees(i, j, packed);
      for (const [x, z, height, radius] of source.fronts?.plants ?? []) if (mine([x, z])) plants.push({ x, z, height, radius, kind: "leafy", deep: false, colour: 0 });
      for (const t of plants) if (t.kind !== "bush") all.add(t, [t.x, t.z, t.x, t.z], t.radius + 8);
      // Crowns that touch at least two others hide each other's trunks.
      const grouped = (t: MeasuredTree) => t.deep || all.at(t.x, t.z).filter((q) => Math.hypot(q.x - t.x, q.z - t.z) < q.radius + t.radius + 1.5).length > 2;
      const crowded = ([x, z]: Point, by: number) => taken.at(x, z).some((q) => Math.hypot(q[0] - x, q[1] - z) < by);
      const hedges = createGrid<WallPiece>(20);
      for (const w of walls) if (w.kind === "hedge") hedges.add(w, pointBox(w.a, w.b), 1);
      for (const t of plants) {
        const known = correct(t.x, t.z);
        if (known === "conifer" && t.kind === "leafy") t.kind = known;
        if (known === "slim" && t.kind !== "bush") [t.kind, t.radius] = ["leafy", Math.min(t.radius, t.height / 4)];
        const bush = t.kind === "bush";
        const p: Point = [t.x, t.z];
        // A mapped hedge is drawn already.
        if (bush && hedges.at(...p).some((w) => gapTo(...p, w.a, w.b) < 0.9)) continue;
        const near = roadside(...p).gap;
        // Out of sight half of them are enough.
        if ((t.deep || bush) && near > gardenView && hash(...p, 9) < 0.5) continue;
        const margin = bush ? 0.35 : 0.45;
        let place = p;
        let found = inspect(at, ...p, margin);
        const reason = found;
        // Crowns hang over the street. The trunk stands beside it, somewhere
        // below the crown.
        const step = bush ? 0.4 : 0.7;
        for (let ring = 1; ring * step <= Math.max(bush ? 2.4 : 1.6, t.radius) && typeof found === "string"; ring++)
          for (let k = 0; k < 12 && typeof found === "string"; k++) {
            place = [p[0] + Math.cos((k * Math.PI) / 6) * ring * step, p[1] + Math.sin((k * Math.PI) / 6) * ring * step];
            found = inspect(at, ...place, margin);
          }
        const tree = typeof found === "string" || (place !== p && crowded(place, bush ? 0.7 : 1.2)) ? undefined : shapeMeasured(t, place, found, grouped(t));
        if (!tree) {
          if (typeof reason === "string") dropped[reason as Reason]++;
          continue;
        }
        if (place !== p) moved++;
        taken.add(place, [...place, ...place], 2);
        trees.push(tree);
      }
      return { trees, walls, moved, dropped };
    }

    // A tree on its own that also belongs to a row or a wood stands once.
    const taken = createGrid<Point>(20);
    const free = ([x, z]: Point, by: number) => !taken.at(x, z).some((q) => Math.hypot(q[0] - x, q[1] - z) < by);
    const mapped: { p: Point; origin: "single" | "row" }[] = [];
    const claim = (p: Point, origin: "single" | "row", by: number) => {
      if (!free(p, by)) return;
      taken.add(p, [p[0], p[1], p[0], p[1]], 5);
      if (mine(p)) mapped.push({ p, origin });
    };
    for (const p of singles.at(...centre)) claim(p, "single", 0.8);
    for (const packed of rows.at(...centre))
      along(line(packed), rowSpacing, (p) => {
        if (p[0] > x0 - 6 && p[0] < x0 + tileSize + 6 && p[1] > z0 - 6 && p[1] < z0 + tileSize + 6) claim(p, "row", 4.5);
      });
    for (const { p, origin } of mapped) {
      let place = p;
      let found = inspect(at, ...p, 0.45);
      const reason = found;
      // The nearest free ground, at most a few steps away.
      for (let ring = 1; ring <= 5 && typeof found === "string"; ring++)
        for (let k = 0; k < 12 && typeof found === "string"; k++) {
          place = [p[0] + Math.cos((k * Math.PI) / 6) * ring * 0.8, p[1] + Math.sin((k * Math.PI) / 6) * ring * 0.8];
          found = inspect(at, ...place, 0.45);
        }
      if (typeof found === "string") {
        dropped[reason as Reason]++;
        continue;
      }
      if (place !== p) moved++;
      trees.push(plant(place, p, origin, found, true));
    }

    const inWood = woods.at(...centre);
    if (inWood.length) {
      const edges = createGrid<[Point, Point]>(20);
      const first = Math.floor(z0 / woodSpacing);
      // Edges that can cross the ray of each line of trees, wood by wood.
      const rings = inWood.map((packed) => {
        const ring = line(packed);
        const rays: [Point, Point][][] = [];
        for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
          const edge: [Point, Point] = [ring[l]!, ring[k]!];
          const box = pointBox(...edge);
          if (box[3] < z0 || box[1] > z0 + tileSize) {
            if (box[3] < z0 - face || box[1] > z0 + tileSize + face) continue;
          } else if (box[2] > x0)
            for (let v = Math.max(0, Math.floor(box[1] / woodSpacing) - first); v <= Math.min(Math.floor((z0 + tileSize) / woodSpacing), Math.floor(box[3] / woodSpacing)) - first; v++) (rays[v] ??= []).push(edge);
          if (box[2] < x0 - face || box[0] > x0 + tileSize + face) continue;
          edges.add(edge, [Math.max(box[0], x0 - 20), Math.max(box[1], z0 - 20), Math.min(box[2], x0 + tileSize + 20), Math.min(box[3], z0 + tileSize + 20)], face);
        }
        return rays;
      });
      for (let v = first; v * woodSpacing < z0 + tileSize; v++)
        for (let u = Math.floor(x0 / woodSpacing); u * woodSpacing < x0 + tileSize; u++) {
          const p: Point = [(u + 0.2 + 0.6 * hash(u, v, 7)) * woodSpacing, (v + 0.2 + 0.6 * hash(u, v, 8)) * woodSpacing];
          const inside = (p: Point) =>
            mine(p) &&
            rings.some((rays) => {
              let odd = false;
              for (const [a, b] of rays[v - first] ?? []) if (crosses(...p, a, b)) odd = !odd;
              return odd;
            });
          if (!inside(p) || !free(p, 4)) continue;
          let depth = face;
          for (const [a, b] of edges.at(...p)) depth = Math.min(depth, gapTo(...p, a, b));
          // Young growth closes the edge of a wood below the crowns.
          const low: Point = [(u + (hash(u, v, 7) < 0.5 ? 0.9 : 0.1)) * woodSpacing, (v + 0.15 + 0.7 * hash(u, v, 10)) * woodSpacing];
          if (depth < face && inside(low)) {
            const found = inspect(at, ...low, 2.2);
            if (typeof found !== "string" && found.gap > 5) trees.push(sapling(low, found));
          }
          // Deep inside, every second tree is enough.
          const thin = hash(u, v, 9) < 0.5;
          if (thin && depth >= face && roadside(...p).gap > roadView) continue;
          const found = inspect(at, ...p, 1.6);
          if (typeof found === "string") {
            dropped[found]++;
            continue;
          }
          trees.push(plant(p, p, "wood", found, found.gap < roadView));
        }
    }
    return { trees, walls, moved, dropped };
  }

  function buildWalls(i: number, j: number, at: Site, mine: (p: Point) => boolean) {
    const out: WallPiece[] = [];
    for (const { kind, line: packed, height, colour } of walls.at((i + 0.5) * tileSize, (j + 0.5) * tileSize)) {
      const points = line(packed);
      const tall = (p: Point) => (kind === "city" ? 5 : kind === "hedge" ? (height ?? 1.5) - 0.15 + 0.3 * hash(...p, 3) : (height ?? 1.4));
      const half = kind === "city" ? 0.7 : kind === "hedge" ? 0.45 : 0.15;
      let previous: WallPiece | undefined;
      for (let k = 1; k < points.length; k++) {
        const [a, b] = [points[k - 1]!, points[k]!];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
        const step = (m: number): Point => [a[0] + ((b[0] - a[0]) * m) / n, a[1] + ((b[1] - a[1]) * m) / n];
        for (let m = 0; m < n; m++) {
          const [p, q] = [step(m), step(m + 1)];
          const mid: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
          // Openings appear wherever a road, path or house interrupts it.
          if (!mine(mid) || [p, mid, q].some((c) => blocks(at, c, half, kind === "city" ? 5 : (height ?? 1.4) + 0.2))) {
            previous = undefined;
            continue;
          }
          const piece: WallPiece = { kind, ...(colour && { colour }), a: p, b: q, ya: foot(p, !!colour), yb: foot(q, !!colour), ha: tall(p), hb: tall(q), first: !previous, last: true };
          if (previous) previous.last = false;
          previous = piece;
          out.push(piece);
        }
      }
    }
    return out;
  }
  // A wall may touch a house and the edge of a pavement, not the road.
  function blocks(at: Site, [x, z]: Point, half: number, top: number) {
    const side = roadside(x, z);
    if (side.free < half) return true;
    if (side.gap < 14 && net.paved!([x + side.tx * half, z + side.tz * half], side.road)) return true;
    if (at.path(x, z) < half || at.house(x, z) < 0) return true;
    const { y } = mesher.groundAt(x, z);
    return y + top > side.room || wet(x, z, y);
  }
  return { build };
}
