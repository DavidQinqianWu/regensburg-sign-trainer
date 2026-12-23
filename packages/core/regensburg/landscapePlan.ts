import { bearing, clamp, delta, distance, local, mapPoint, move } from "../algorithms/roads/geometry.ts";
import { laneWidth, roadWidth } from "../algorithms/roads/lanes.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import { areaKinds, contains, lineKinds, pointKinds, unpackLine, type AreaKind, type Direction, type LandscapeSource, type LineKind, type Panel, type PointKind } from "./landscape.ts";
import { createSites } from "./nameSigns.ts";
import { tileSize } from "./roadMesh.ts";
import { arrives, collectArms, leaves, roadRank, type Arm } from "./roads.ts";
import type { PlacedSign } from "./signPlan.ts";
import type { SurroundingsSource } from "./surroundings.ts";

export type Arrow = "up" | "right" | "left" | "slightRight" | "slightLeft" | "down";
/** A signpost panel. Blue leads to a motorway, white stays within a town. */
export type Board = {
  p: Point;
  y: number; // Foot of the posts, or the road below a panel on a gantry.
  yaw: number; // Direction of travel of its readers.
  up: number; // Height of the middle above y.
  width: number;
  height: number;
  row: number; // Height of one line of text.
  tone: "yellow" | "blue" | "white";
  panel: Panel;
  arrow: Arrow;
  posts: boolean;
  inferred: boolean;
  way: number;
};
/** The real name on a town sign, in front of the blank sign or on a new post. */
export type TownPlate = { p: Point; y: number; yaw: number; up: number; width: number; height: number; name: string; leaving: boolean; post: boolean };
export type BarrierPiece = { kind: "fence" | "timber" | "screen"; a: Point; b: Point; ya: number; yb: number; height: number };
export type Ribbon = { kind: "rail" | "stream"; left: [Point, number]; right: [Point, number]; left2: [Point, number]; right2: [Point, number]; at: number; length: number };
export type Thing = { kind: PointKind | "gantry" | "portal"; p: Point; y: number; yaw: number; height: number; length?: number };
export type Span = { a: [number, number, number]; b: [number, number, number]; sag: number };
export type Canopy = { ring: Point[]; y: number; height: number; posts: Point[] };
export type SolarRow = { p: Point; y: number; length: number };
export type LandscapeTile = {
  boards: Board[];
  towns: TownPlate[];
  barriers: BarrierPiece[];
  ribbons: Ribbon[];
  things: Thing[];
  spans: Span[];
  canopies: Canopy[];
  solar: SolarRow[];
};

// Sizes that nobody mapped, in metres. Typical German ones.
export const heights: Record<PointKind | "fence" | "timber" | "screen", number> = {
  tower: 28, pole: 10, catenary: 8, lamp: 16, antenna: 25, lattice: 20, landmark: 140, advert: 18, column: 3.4, billboard: 3.6, cross: 3, flag: 8, fence: 1.7, timber: 2.8, screen: 3.6,
};
export const armsOf = {
  // Two arms with six cables, as on most 110 kV lines, and the lightning wire.
  tower: [[-8.6, 0.68], [-5.2, 0.68], [5.2, 0.68], [8.6, 0.68], [-5.6, 0.84], [5.6, 0.84], [0, 1]],
  pole: [[-0.8, 0.97], [0, 1.03], [0.8, 0.97]],
} as const;

const motorwayRef = /^A \d/;
const isMotorway = (road: Road) => road.kind === "motorway" || (road.kind === "motorway_link" && road.setting === "motorway");

// All of it is planned once. Only the ground heights wait for their tile.
export function createLandscapePlan(map: Regensburg, source: LandscapeSource, surroundings: SurroundingsSource) {
  const { net, mesher, surface, city, traffic } = map;
  const roads = new Map(city.roads.map((r) => [r.id, r]));
  const arms = collectArms(city.roads);
  const sites = createSites(map, surroundings);
  const signs = traffic.signs.map(mapPoint);
  const tiles = new Map<string, { boards: Board[]; towns: TownPlate[]; pieces: { kind: LineKind; a: Point; b: Point; at: number; height: number }[]; things: Omit<Thing, "y">[]; wires: { kind: number; a: Point; b: Point; ya: number; yb: number }[]; roofs: [number, number[]][]; solar: Point[][] }>();
  const tile = ([x, z]: Point) => {
    const key = Math.floor(x / tileSize) + ":" + Math.floor(z / tileSize);
    if (!tiles.has(key)) tiles.set(key, { boards: [], towns: [], pieces: [], things: [], wires: [], roofs: [], solar: [] });
    return tiles.get(key)!;
  };

  // Off every carriageway and path at ground level.
  function open(p: Point, margin: number) {
    const [x, z] = p;
    const { y } = mesher.groundAt(x, z);
    for (const s of surface.near(x, z)) {
      if (s.road.bridge || s.road.tunnel) continue;
      const along = clamp((x - s.x) * s.ux + (z - s.z) * s.uz, 0, s.length);
      const gap = Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) - s.half;
      if (gap < margin) return false;
      if (gap < 6 && net.paved!(p, s.road)) return false;
    }
    return sites.free(p, y, margin, 0);
  }

  // Points before a junction, seen by those who drive towards it.
  function* before(arm: Arm, from: number, to: number) {
    let here = arm,
      gone = 0;
    while (gone < to) {
      const { road, index, step } = here;
      const [a, b] = [road.points[index]!, road.points[index + step]!];
      const length = distance(a, b);
      for (let d = Math.max(0, Math.ceil((from - gone) / 2) * 2); d < length && gone + d <= to; d += 2) yield { p: move(a, here.yaw, d), yaw: here.yaw + Math.PI, road, gone: gone + d };
      gone += length;
      const node = road.nodeIds![index + step]!;
      const next = (arms.get(node) ?? []).filter((a) => !(a.road === road && a.step === -step) && arrives(a) && Math.cos(a.yaw - here.yaw) > 0.86).sort((a, b) => Math.cos(b.yaw - here.yaw) - Math.cos(a.yaw - here.yaw))[0];
      if (!next) return;
      here = next;
    }
  }
  function measure(panel: Panel, road: Road) {
    const row = isMotorway(road) ? 0.66 : road.setting === "urban" ? 0.38 : 0.56;
    const refs = panel.refs.join("  ").length * 0.44 + (panel.refs.length ? 0.5 : 0);
    const longest = Math.max(refs, ...panel.to.map((n) => 0.4 * n.length));
    const lines = panel.to.length + (panel.refs.length ? 1.15 : 0);
    return { row, width: Math.max(1.5, row * (longest + 2.2)), height: row * (lines + 0.45) };
  }
  const beyond = (road: Road) => (road.kind === "motorway" || (road.kind === "trunk" && road.profile?.directionSource === "oneway") ? 2.5 : 0);

  function placeBoard(panel: Panel, arm: Arm, arrow: Arrow, inferred: boolean, way: number) {
    const main = arm.road;
    const [from, to] = isMotorway(main) ? [30, 130] : main.setting === "urban" ? [8, 60] : [16, 100];
    const { row, width, height } = measure(panel, main);
    // The number of a federal road is on yellow, also where a motorway ends.
    const blue = main.kind === "motorway" || panel.refs.some((r) => motorwayRef.test(r)) || (!panel.refs.length && !inferred && /^motorway/.test(roads.get(way)?.kind ?? ""));
    const junction = main.points[arm.index]!;
    const others = signs.filter((q) => distance(q, junction) < to + 50);
    // Another sign shortly before this one would hide its text.
    const hidden = (q: Point, yaw: number) =>
      others.some((o) => {
        const { ahead, right } = local(o, q, yaw);
        return ahead > -28 && ahead < 3 && Math.abs(right) < width / 2 + 0.5;
      });
    for (const strict of [true, false]) {
      for (const { p, yaw, road } of before(arm, from, to)) {
        const level = net.height(p, road);
        for (const out of [0, 0.5, 1, 1.6, 2.4, 3.4, 4.6]) {
          const right = roadWidth(road) / 2 + beyond(road) + 0.9 + width / 2 + out;
          const q = move(p, yaw, 0, right);
          const across = [-0.5, -0.25, 0, 0.25, 0.5].map((k) => move(q, yaw, 0, k * (width + 0.1)));
          if (!across.every((e) => sites.free(e, level, 0.6, 0.2) && open(e, 0.6))) continue;
          if (!sites.clear([across[0]!, q, across[4]!]) || (strict && hidden(q, yaw))) continue;
          const foot = Math.min(...across.map((e) => mesher.groundAt(...e).y));
          // Not at the bottom of an embankment, with legs as long as a tree.
          if (level - foot > 1.8) continue;
          const legs = isMotorway(road) ? 1.6 : road.setting === "urban" ? 2.1 : 1.5;
          const board: Board = {
            p: q,
            y: foot,
            yaw,
            up: 0,
            width,
            height,
            row,
            tone: blue ? "blue" : panel.local?.length === panel.to.length && panel.to.length ? "white" : "yellow",
            panel,
            arrow,
            posts: true,
            inferred,
            way,
          };
          // Measured from the road, as the driver sees it.
          board.up = Math.max(level, board.y) - board.y + legs + height / 2;
          for (const e of [across[0]!, q, across[4]!]) sites.addPost({ p: e, keep: 1.5, yaw });
          return board;
        }
      }
    }
    return;
  }

  // Signs before a fork: one for each road that arrives there.
  function signpost({ way, reverse, panels, inferred }: Direction) {
    const road = roads.get(way);
    if (!road) return [];
    const node = reverse ? road.nodeIds!.at(-1)! : road.nodeIds![0]!;
    const here = arms.get(node) ?? [];
    const own = here.find((a) => a.road === road && (reverse ? a.step < 0 : a.step > 0));
    if (!own) return [];
    const boards: Board[] = [];
    for (const arm of here) {
      if (arm.road === road || !arrives(arm) || roadRank(arm.road) < 3) continue;
      const travel = arm.yaw + Math.PI;
      const turn = delta(own.yaw, travel);
      if (Math.abs(turn) > 2) continue;
      // Without another way to go there is nothing to decide.
      const others = here.filter((a) => a !== own && a !== arm && leaves(a) && Math.abs(delta(a.yaw, travel)) < 2);
      if (!others.length) continue;
      let arrow: Arrow = Math.abs(turn) > 0.9 ? (turn > 0 ? "right" : "left") : Math.abs(turn) > 0.06 ? (turn > 0 ? "slightRight" : "slightLeft") : "up";
      // Two nearly parallel ways: the one further to the right turns off.
      if (Math.abs(turn) < 0.35) {
        const side = Math.sign(Math.min(...others.map((a) => delta(own.yaw, a.yaw)).map((d) => (Math.abs(d) < 1e-3 ? 0 : d))));
        arrow = /_link$/.test(road.kind ?? "") && !/_link$/.test(arm.road.kind ?? "") ? (side < 0 ? "slightLeft" : "slightRight") : side > 0 ? "slightRight" : "up";
      }
      const board = placeBoard(panels[0]!, arm, arrow, !!inferred, way);
      if (board) boards.push(board);
    }
    return boards;
  }

  const gantries = source.lines.filter(([k]) => lineKinds[k] === "gantry").map(([, , line]) => unpackLine(line));
  // Where two segments cross, as a fraction of the first one.
  function crossing(a: Point, b: Point, c: Point, d: Point) {
    const [rx, rz, sx, sz] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
    const den = rx * sz - rz * sx;
    if (!den) return;
    const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den,
      u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
  }
  // Text for single lanes hangs above them, if a gantry crosses this way.
  function laneSign({ way, reverse, panels }: Direction) {
    const road = roads.get(way);
    if (!road || reverse) return [];
    for (const line of gantries)
      for (let k = 1; k < line.length; k++)
        for (let i = 1; i < road.points.length; i++) {
          const [a, b] = [road.points[i - 1]!, road.points[i]!];
          const t = crossing(a, b, line[k - 1]!, line[k]!);
          if (t === undefined) continue;
          const yaw = bearing(a, b);
          const p = move(a, yaw, t * distance(a, b) - 0.35);
          const y = net.height(p, road);
          let lane = 0;
          return panels.map((panel): Board => {
            const span = panel.lanes ?? 1;
            const size = measure(panel, road);
            const width = Math.min(span * laneWidth(road) - 0.3, Math.max(size.width, 3));
            const offset = -roadWidth(road) / 2 + (lane + span / 2) * laneWidth(road);
            lane += span;
            return { p: move(p, yaw, 0, offset), y, yaw, up: 5.4 + size.height / 2, width, height: size.height, row: size.row, tone: "blue", panel, arrow: "down", posts: false, inferred: false, way };
          });
        }
    return [];
  }

  // Mapped text first: an inferred sign gives way to a real one.
  for (const d of [...source.directions].sort((a, b) => Number(!!a.inferred) - Number(!!b.inferred)))
    for (const board of d.overhead ? laneSign(d) : signpost(d)) tile(board.p).boards.push(board);

  // Town signs: the map infers where most of them stand, from the same node.
  const named = new Map(source.towns.map((t) => [t.node, t]));
  const signed = new Set<number>();
  for (const s of traffic.signs as PlacedSign[]) {
    const code = (s.stack ?? [s.code!]).find((c) => c === "310" || c === "311");
    const node = Number(/^ai-(\d+)-/.exec(s.id)?.[1]);
    const town = named.get(node);
    if (!code || !town) continue;
    signed.add(node);
    const road = roads.get(s.candidateWay!)!;
    const p = mapPoint(s),
      yaw = ((s.heading ?? 0) * Math.PI) / 180;
    const size = (road.setting === "motorway" ? 1.05 : road.setting === "rural" ? 0.84 : 0.7) * 1.5;
    tile(p).towns.push({ p: move(p, yaw, -0.03), y: net.height(p, road), yaw, up: 2.15, width: size * 1.14, height: size * 0.78, name: town.name, leaving: code === "311", post: false });
  }
  for (const town of source.towns) {
    if (signed.has(town.node) || town.yaw === undefined) continue;
    for (const leaving of [false, true]) {
      // The sign stands at the limit, right of those who pass it.
      const travel = town.yaw + (leaving ? Math.PI : 0);
      const arm = (arms.get(town.node) ?? []).filter(arrives).find((a) => Math.cos(a.yaw + Math.PI - travel) > 0.8);
      if (!arm) continue;
      const [width, height] = [1.35, 0.9];
      search: for (const { p, yaw, road } of before(arm, 0, 60))
        for (const out of [0, 0.5, 1, 1.8, 2.8]) {
          const q = move(p, yaw, 0, roadWidth(road) / 2 + (road.setting === "urban" ? 0.6 : 1.2) + width / 2 + out);
          const ends = [-0.5, 0, 0.5].map((k) => move(q, yaw, 0, k * width));
          const level = net.height(p, road);
          if (!ends.every((e) => sites.free(e, level, 0.4, 0.2) && open(e, 0.4)) || !sites.clear(ends)) continue;
          const y = mesher.groundAt(...q).y;
          tile(q).towns.push({ p: q, y, yaw, up: Math.max(0, level - y) + 2.05, width, height, name: town.name, leaving, post: true });
          sites.addPost({ p: q, keep: 1.5, yaw });
          break search;
        }
    }
  }

  // Long lines in short pieces, so that they follow the ground.
  for (const [code, height, packed] of source.lines) {
    const kind = lineKinds[code]!;
    const line = unpackLine(packed);
    if (kind === "gantry" || kind === "portal") {
      const [a, b] = [line[0]!, line.at(-1)!];
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      tile(mid).things.push({ kind, p: mid, yaw: bearing(a, b) - Math.PI / 2, height: kind === "gantry" ? 7 : 8.6, length: distance(a, b) });
      continue;
    }
    let at = 0;
    const step = kind === "rail" || kind === "stream" ? 5 : 3;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const length = distance(a, b);
      const n = Math.max(1, Math.ceil(length / step));
      for (let k = 0; k < n; k++) {
        const cut = (t: number): Point => [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n];
        tile(cut(k + 0.5)).pieces.push({ kind, a: cut(k), b: cut(k + 1), at: at + (length * k) / n, height: height / 10 });
      }
      at += length;
    }
  }

  // The towers of a line face along it.
  const facing = new Map<string, number>();
  const key = (p: Point) => Math.round(p[0]) + ":" + Math.round(p[1]);
  for (const [, packed] of source.wires) {
    const line = unpackLine(packed);
    line.forEach((p, i) => facing.set(key(p), bearing(line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!)));
  }
  const nearestRoad = (p: Point) => {
    let best: { gap: number; yaw: number } = { gap: Infinity, yaw: 0 };
    for (const s of surface.near(...p)) {
      const [dx, dz] = [p[0] - s.x, p[1] - s.z];
      const along = clamp(dx * s.ux + dz * s.uz, 0, s.length);
      const gap = Math.hypot(dx - along * s.ux, dz - along * s.uz);
      if (gap < best.gap) best = { gap, yaw: bearing(p, [s.x + along * s.ux, s.z + along * s.uz]) };
    }
    return best;
  };
  const dropped = { points: 0 };
  for (const [code, x, z, height] of source.points) {
    const kind = pointKinds[code]!;
    // Hoardings and columns are read from the road beside them.
    const look = nearestRoad([x, z]);
    const yaw = facing.get(key([x, z])) ?? (look.gap < Infinity ? look.yaw + Math.PI : 0);
    const margin = kind === "column" ? 0.9 : kind === "billboard" ? 2 : kind === "tower" ? 3.2 : kind === "landmark" ? 6 : 0.4;
    // The great tower rises out of its own building, far from any road.
    let p: Point | undefined = open([x, z], margin) || (kind === "landmark" && look.gap > 25) ? [x, z] : undefined;
    for (let ring = 1; ring <= 6 && !p; ring++)
      for (let k = 0; k < 12 && !p; k++) {
        const q = move([x, z], (k * Math.PI) / 6, ring);
        if (open(q, margin)) p = q;
      }
    if (!p) {
      dropped.points++;
      continue;
    }
    tile(p).things.push({ kind, p, yaw, height: height / 10 || heights[kind] });
  }
  for (const [kind, packed] of source.wires) {
    const line = unpackLine(packed);
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      tile(mid).wires.push({ kind, a, b, ya: facing.get(key(a))!, yb: facing.get(key(b))! });
    }
  }
  for (const roof of source.roofs) {
    const ring = unpackLine(roof[1]);
    tile(ring[0]!).roofs.push(roof);
  }
  for (const [code, packed] of source.areas)
    if (areaKinds[code] === ("solar" satisfies AreaKind)) {
      const ring = unpackLine(packed);
      const seen = new Set<string>();
      const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
      for (let x = Math.min(...xs); x < Math.max(...xs) + tileSize; x += tileSize)
        for (let z = Math.min(...zs); z < Math.max(...zs) + tileSize; z += tileSize) {
          const k = Math.floor(x / tileSize) + ":" + Math.floor(z / tileSize);
          if (!seen.has(k)) tile([x, z]).solar.push(ring);
          seen.add(k);
        }
    }

  // The ground as it is drawn: flat triangles on a grid of 5 m.
  const grid = new Map<number, number>();
  function corner(u: number, v: number) {
    const k = (u + 20000) * 40009 + v + 20000;
    let y = grid.get(k);
    if (y === undefined) grid.set(k, (y = mesher.groundAt(u * 5, v * 5).y));
    return y;
  }
  function drawnGround([x, z]: Point) {
    const [u, v] = [Math.floor(x / 5), Math.floor(z / 5)];
    const [s, t] = [x / 5 - u, z / 5 - v];
    const [b, c] = [corner(u + 1, v), corner(u, v + 1)];
    if (s + t <= 1) {
      const a = corner(u, v);
      return a + s * (b - a) + t * (c - a);
    }
    const d = corner(u + 1, v + 1);
    return d + (1 - s) * (c - d) + (1 - t) * (b - d);
  }

  function build(i: number, j: number): LandscapeTile | undefined {
    const found = tiles.get(i + ":" + j);
    if (!found) return;
    grid.clear();
    const barriers: BarrierPiece[] = [],
      ribbons: Ribbon[] = [];
    for (const { kind, a, b, at, height } of found.pieces) {
      const yaw = bearing(a, b),
        length = distance(a, b);
      if (kind === "rail" || kind === "stream") {
        const half = kind === "rail" ? 1.7 : (height || 1.6) / 2;
        const by = kind === "rail" ? 0.22 : 0.06;
        const side = (p: Point, right: number): [Point, number] => {
          const q = move(p, yaw, 0, right);
          return [q, drawnGround(q) + by];
        };
        ribbons.push({ kind, left: side(a, -half), right: side(a, half), left2: side(b, -half), right2: side(b, half), at, length });
        continue;
      }
      // An opening wherever a road or a path passes.
      const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (![a, mid, b].every((p) => open(p, 0.3))) continue;
      const known = kind as BarrierPiece["kind"];
      barriers.push({ kind: known, a, b, ya: drawnGround(a), yb: drawnGround(b), height: height || heights[known] });
    }
    const spans: Span[] = found.wires.flatMap(({ kind, a, b, ya, yb }) => {
      const [set, tall] = kind ? [armsOf.tower, heights.tower] : [armsOf.pole, heights.pole];
      const [ga, gb] = [mesher.groundAt(...a).y, mesher.groundAt(...b).y];
      // Neighbouring towers may be mapped with opposite directions.
      const flip = Math.cos(ya - yb) < 0 ? -1 : 1;
      return set.map(([out, up]) => {
        const [p, q] = [move(a, ya, 0, out), move(b, yb, 0, out * flip)];
        return { a: [p[0], ga + up * tall, p[1]], b: [q[0], gb + up * tall, q[1]], sag: Math.min(9, distance(a, b) ** 2 / 11000) } as Span;
      });
    });
    const canopies = found.roofs.map(([height, packed]): Canopy => {
      const ring = unpackLine(packed);
      const x = ring.reduce((n, p) => n + p[0], 0) / ring.length,
        z = ring.reduce((n, p) => n + p[1], 0) / ring.length;
      // Pillars stand a little inside the corners.
      const posts = height > 150 ? [] : ring
        .filter((p, k) => ring.findIndex((q) => distance(p, q) < 5) === k)
        .map((p): Point => [p[0] + (x - p[0]) * 0.22, p[1] + (z - p[1]) * 0.22])
        .filter((p) => open(p, 0.4))
        .slice(0, 12);
      return { ring, y: Math.max(...ring.map((p) => mesher.groundAt(...p).y)), height: height / 10, posts };
    });
    const solar: SolarRow[] = [];
    for (const ring of found.solar)
      for (let z = Math.ceil((j * tileSize) / 6.5) * 6.5; z < (j + 1) * tileSize; z += 6.5)
        for (let x = i * tileSize + 4; x < (i + 1) * tileSize; x += 8) {
          if (![-4.2, 0, 4.2].every((d) => contains(ring, x + d, z - 1.6) && contains(ring, x + d, z + 1.6))) continue;
          if (open([x, z], 3)) solar.push({ p: [x, z], y: drawnGround([x, z]), length: 7.7 });
        }
    return {
      boards: found.boards,
      towns: found.towns,
      barriers,
      ribbons,
      things: found.things.map((t) => ({ ...t, y: mesher.groundAt(...t.p).y })),
      spans,
      canopies,
      solar,
    };
  }
  return { tile: build, tiles: () => [...tiles.keys()].map((k) => k.split(":").map(Number) as Point), dropped };
}
export type LandscapePlan = ReturnType<typeof createLandscapePlan>;
