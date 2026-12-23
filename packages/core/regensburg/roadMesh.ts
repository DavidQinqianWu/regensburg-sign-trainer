import { bearing, clamp, delta, distance, local, move } from "../algorithms/roads/geometry.ts";
import { laneWidth, refugeShift, roadWidth } from "../algorithms/roads/lanes.ts";
import { laneArrows, zebraOffsets } from "../algorithms/roads/roadPaint.ts";
import type { Point, Refuge, Road, SeparatePath } from "../data/roads.ts";
import { createPathIndex, drawPaths } from "./pathMesh.ts";
import { degree } from "./controls.ts";
import { collectArms, leaves, roadRank, type Arm } from "./roads.ts";
import { heightOn, levelGap, type Surface } from "./surface.ts";
import type { Terrain } from "./terrain.ts";
import { waterLevel } from "./terrain.ts";

export const tileSize = 160;
export type Layer =
  | "asphalt"
  | "shared"
  | "paving"
  | "cycle"
  | "kerb"
  | "gravel"
  | "verge"
  | "concrete"
  | "ceiling"
  | "island"
  | "water"
  | "paint";
export type TileMesh = {
  layers: Record<Layer, number[]>; // Triangles as x, y, z triples.
  ground: { positions: number[]; index: number[]; wild: number[] };
  rails: { p: Point; y: number; yaw: number; length: number; pitch: number }[];
  posts: { p: Point; y: number; yaw: number }[];
};
export type Xyz = readonly [number, number, number];
type Fillet = {
  corner: Point;
  centre: Point;
  radius: number;
  from: number; // Angle of the first tangent point around the centre.
  sweep: number;
  height: number;
  a: Arm;
  b: Arm;
  points: Point[];
};
type Station = { p: Point; nx: number; nz: number; m: number; at: number };
type Line = { road: Road; stations: Station[]; length: number; flare: [number, number] };

const ahead = (s: { x: number; z: number; ux: number; uz: number }, x: number, z: number) =>
  (x - s.x) * s.ux + (z - s.z) * s.uz;
const isRaised = (road: Road) => !!road.bridge;

const hasShoulder = (road: Road) => road.kind === "motorway" || (road.kind === "trunk" && road.profile?.directionSource === "oneway");

export function createRoadMesher(roads: Road[], surface: Surface, terrain: Terrain, signalCrossings = new Set<number>(), separate: SeparatePath[] = []) {
  const arms = collectArms(roads);
  const lines = new Map<Road, Line>(roads.map((road) => [road, layout(road)]));
  const tiles = new Map<string, { roads: Set<Line>; fillets: Fillet[]; discs: { p: Point; r: number; y: number }[]; islands: { p: Point; ring: Point[]; y: number }[] }>();
  const cover = new Map<string, Fillet[]>();
  const tileKey = (i: number, j: number) => i + ":" + j;
  const bucket = (x: number, z: number) => {
    const key = tileKey(Math.floor(x / tileSize), Math.floor(z / tileSize));
    if (!tiles.has(key)) tiles.set(key, { roads: new Set(), fillets: [], discs: [], islands: [] });
    return tiles.get(key)!;
  };

  // The way that continues this one beyond its end, if there is one.
  function continuation(road: Road, end: 0 | 1) {
    const index = end ? road.points.length - 1 : 0;
    const node = road.nodeIds![index]!;
    const here = arms.get(node)!;
    const own = here.find((a) => a.road === road && a.index === index);
    if (!own) return;
    const others = here.filter((a) => a !== own);
    if (others.length === 1) return others[0];
    return others
      .filter((a) => Math.cos(a.yaw - own.yaw) < -0.93)
      .sort((a, b) => Math.abs(roadRank(a.road) - roadRank(road)) - Math.abs(roadRank(b.road) - roadRank(road)) || Math.cos(a.yaw - own.yaw) - Math.cos(b.yaw - own.yaw))[0];
  }

  function layout(road: Road): Line {
    const { points } = road;
    const last = points.length - 1;
    const before = continuation(road, 0),
      after = continuation(road, 1);
    let at = 0;
    const stations = points.map((p, i): Station => {
      if (i) at += distance(points[i - 1]!, p);
      const into = i ? bearing(points[i - 1]!, p) : before ? before.yaw + Math.PI : bearing(p, points[1]!);
      const out = i < last ? bearing(p, points[i + 1]!) : after ? after.yaw : into;
      const half = delta(out, into) / 2;
      const yaw = into + half;
      // Mitre the joint. Very sharp bends get a disc instead of a spike.
      const m = 1 / Math.max(0.62, Math.cos(half));
      return { p, nx: Math.cos(yaw), nz: Math.sin(yaw), m, at };
    });
    const extra = (arm: Arm | undefined) => {
      if (!arm || arm.road.bridge !== road.bridge) return 0;
      return Math.max(0, (roadWidth(arm.road) - roadWidth(road)) / 2);
    };
    return { road, stations, length: at, flare: [extra(before), extra(after)] };
  }
  // Widen gradually where the next way has more lanes, and around refuges.
  function halfAt(line: Line, at: number) {
    const around = line.road.refuges ? refugeShift(line.road, pointAt(line, at, 0)) : 0;
    const taper = Math.min(18, line.length * 0.6);
    const from = line.flare[0] * clamp(1 - at / taper, 0, 1),
      to = line.flare[1] * clamp(1 - (line.length - at) / taper, 0, 1);
    return roadWidth(line.road) / 2 + Math.max(from, to) + around;
  }
  function indexAt(line: Line, at: number) {
    let i = 0;
    while (i < line.stations.length - 2 && line.stations[i + 1]!.at <= at) i++;
    return i;
  }
  function pointAt(line: Line, at: number, offset: number): Point {
    const i = indexAt(line, at);
    const a = line.stations[i]!,
      b = line.stations[i + 1]!;
    const t = b.at > a.at ? (at - a.at) / (b.at - a.at) : 0;
    return [
      (a.p[0] + a.nx * a.m * offset) * (1 - t) + (b.p[0] + b.nx * b.m * offset) * t,
      (a.p[1] + a.nz * a.m * offset) * (1 - t) + (b.p[1] + b.nz * b.m * offset) * t,
    ];
  }
  function roadHeight(line: Line, at: number) {
    const i = indexAt(line, at);
    const a = line.stations[i]!,
      b = line.stations[i + 1]!;
    const h = line.road.profileHeights![i]!;
    const n = h.length - 1;
    const u = clamp(((at - a.at) / (b.at - a.at || 1)) * n, 0, n);
    const k = Math.min(n - 1, Math.floor(u));
    return h[k]! + (h[k + 1]! - h[k]!) * (u - k);
  }

  // A cycle lane that follows the kerb around the corner is part of the road.
  const lanesAround = new Map<Fillet, number>();
  function laneAround(f: Fillet) {
    let width = lanesAround.get(f);
    if (width === undefined) {
      width = cornerProfile(f.a, f.b).reduce((n, s) => n + (s.layer === "asphalt" ? s.width : 0), 0);
      lanesAround.set(f, width);
    }
    return width;
  }
  // With a margin the corner reaches beyond its kerb, like any other edge.
  function inFillet(x: number, z: number, y: number, margin = 0) {
    for (const f of cover.get(Math.floor(x / 20) + ":" + Math.floor(z / 20)) ?? []) {
      if (Math.abs(f.height - y) > levelGap) continue;
      const beyond = margin && margin + laneAround(f);
      const d = Math.hypot(x - f.centre[0], z - f.centre[1]);
      if (d <= f.radius - beyond) continue;
      const [p, q, r] = [f.corner, f.points[0]!, f.points.at(-1)!];
      const side = (a: Point, b: Point) => (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
      const s = [side(p, q), side(r, p), d < f.radius && beyond ? 0 : side(q, r)];
      if (s.every((v) => v >= -0.02) || s.every((v) => v <= 0.02)) return true;
    }
    return false;
  }
  // Asphalt of another road on the same level.
  function covered(x: number, z: number, y: number, road?: Road, minimum = -1, inset = 0.03) {
    for (const s of surface.near(x, z)) {
      if (s.road === road || roadRank(s.road) < minimum) continue;
      const a = ahead(s, x, z);
      if (a < 0 || a > s.length) continue;
      const across = Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux);
      if (across < s.half - inset && Math.abs(heightOn(s, a) - y) < levelGap) return true;
    }
    return false;
  }

  // Room to drive beyond the nominal width: rounded corners, tapers where a
  // lane begins, hard shoulders, and the disc in the middle of a junction.
  function paved([x, z]: Point, road?: Road, margin = 0.3) {
    const y = surface.height([x, z], road);
    if (inFillet(x, z, y, margin)) return true;
    const i = Math.floor(x / tileSize),
      j = Math.floor(z / tileSize);
    for (let u = i - 1; u <= i + 1; u++)
      for (let v = j - 1; v <= j + 1; v++)
        if (tiles.get(tileKey(u, v))?.discs.some((d) => Math.abs(d.y - y) < levelGap && Math.hypot(d.p[0] - x, d.p[1] - z) < d.r)) return true;
    return surface.near(x, z).some((s) => {
      const along = ahead(s, x, z);
      // The outside of a bend lies between two segments.
      if (along < -1.2 || along > s.length + 1.2 || Math.abs(heightOn(s, along) - y) > levelGap) return false;
      const line = lines.get(s.road)!;
      const across = (x - s.x) * -s.uz + (z - s.z) * s.ux;
      const lane = s.road.profile?.sides?.find((p) => p.lane && Math.sign(p.offset) === Math.sign(across));
      const shoulder = hasShoulder(s.road) ? (across > 0 ? 2.5 : 0.8) : (lane?.width ?? 0);
      return Math.abs(across) < halfAt(line, line.stations[s.i]!.at + along) + shoulder + margin;
    });
  }

  // Round off the kerbs between neighbouring arms.
  for (const here of arms.values()) {
    const [first] = here;
    const p = first!.road.points[first!.index]!;
    const y = nodeHeight(first!);
    if (degree(here) < 3) {
      const bend = here.length === 2 ? Math.abs(delta(here[0]!.yaw, here[1]!.yaw + Math.PI)) : 0;
      if (bend > 0.9) bucket(...p).discs.push({ p, r: Math.min(...here.map((a) => roadWidth(a.road))) / 2, y });
      continue;
    }
    bucket(...p).discs.push({ p, r: Math.max(...here.map((a) => roadWidth(a.road))) / 2 - 0.05, y });
    const sorted = [...here].sort((a, b) => a.yaw - b.yaw);
    for (const [i, a] of sorted.entries()) {
      const b = sorted[(i + 1) % sorted.length]!;
      const angle = (delta(b.yaw, a.yaw) + 2 * Math.PI) % (2 * Math.PI);
      if (angle < 0.5 || angle > 2.8) continue;
      const [ha, hb] = [roadWidth(a.road) / 2, roadWidth(b.road) / 2];
      // Where the right edge of one arm meets the left edge of the next.
      const alongA = (hb + ha * Math.cos(angle)) / Math.sin(angle);
      const alongB = (ha + hb * Math.cos(angle)) / Math.sin(angle);
      const corner = move(p, a.yaw, alongA, ha);
      const room = Math.min(reachOf(a) - alongA, reachOf(b) - alongB, 16);
      const rank = Math.min(roadRank(a.road), roadRank(b.road));
      const rural = a.road.setting !== "urban" || b.road.setting !== "urban";
      const wish = a.road.roundabout || b.road.roundabout ? 9 : rural ? 10 : rank >= 2 ? 8 : 5;
      const radius = Math.min(wish, room * Math.tan(angle / 2));
      if (radius < 0.7) continue;
      const toCentre = radius / Math.sin(angle / 2);
      const centre = move(corner, a.yaw + angle / 2, toCentre);
      const start = move(corner, a.yaw, radius / Math.tan(angle / 2));
      const from = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
      const sweep = -(Math.PI - angle);
      const steps = Math.max(4, Math.ceil((radius * (Math.PI - angle)) / 1.2));
      const points = Array.from({ length: steps + 1 }, (_, k): Point => {
        const t = from + (sweep * k) / steps;
        return [centre[0] + radius * Math.cos(t), centre[1] + radius * Math.sin(t)];
      });
      const fillet: Fillet = { corner, centre, radius, from, sweep, height: y, a, b, points };
      bucket(...corner).fillets.push(fillet);
      const xs = [corner, ...points].map((q) => Math.floor(q[0] / 20)),
        zs = [corner, ...points].map((q) => Math.floor(q[1] / 20));
      for (let u = Math.min(...xs); u <= Math.max(...xs); u++)
        for (let v = Math.min(...zs); v <= Math.max(...zs); v++) {
          const key = u + ":" + v;
          if (!cover.has(key)) cover.set(key, []);
          cover.get(key)!.push(fillet);
        }
    }
  }
  function nodeHeight(arm: Arm) {
    const { road, index, step } = arm;
    return step === 1 ? road.profileHeights![index]![0]! : road.profileHeights![index - 1]!.at(-1)!;
  }
  // How far an arm runs roughly straight.
  function reachOf(arm: Arm) {
    const { road, index, step } = arm;
    let run = 0;
    for (let i = index; road.points[i + step] && run < 20; i += step) {
      const [a, b] = [road.points[i]!, road.points[i + step]!];
      if (Math.abs(delta(bearing(a, b), arm.yaw)) > 0.09) break;
      run += distance(a, b);
    }
    return run;
  }

  for (const line of lines.values()) {
    for (let at = 0; ; at += 4) {
      const [x, z] = pointAt(line, Math.min(at, line.length), 0);
      bucket(x, z).roads.add(line);
      if (at >= line.length) break;
    }
    for (const s of line.stations) bucket(...s.p).roads.add(line);
  }

  // Grass or a painted dot in the middle of each ring.
  const used = new Set<Road>();
  for (const road of roads) {
    if (!road.roundabout || used.has(road)) continue;
    const ring: Point[] = [];
    let part: Road | undefined = road;
    while (part && !used.has(part)) {
      used.add(part);
      const line = lines.get(part)!;
      for (const s of line.stations.slice(0, -1)) ring.push(pointAt(line, s.at + 1e-6, -roadWidth(part) / 2 - 0.1));
      const end: number = part.nodeIds!.at(-1)!;
      part = arms.get(end)?.find((a) => a.road.roundabout && a.index === 0 && leaves(a))?.road;
    }
    if (part !== road || ring.length < 5) continue;
    const p: Point = [ring.reduce((n, q) => n + q[0], 0) / ring.length, ring.reduce((n, q) => n + q[1], 0) / ring.length];
    bucket(...p).islands.push({ p, ring, y: road.profileHeights![0]![0]! });
  }

  // Refuge islands, each kept once although several ways refer to it.
  type Island = { p: Point; yaw: number; road: Road; half: number; y: number };
  const refuges = new Map<Refuge["p"], Island>();
  const refugeCells = new Map<string, Island[]>();
  for (const road of roads)
    for (const [i, p] of (road.refuges ? road.points : []).entries()) {
      const refuge = road.refuges!.find((r) => distance(r.p, p) < 0.02);
      const key = refuge && [...refuges.keys()].find((q) => distance(q, p) < 0.02);
      if (!refuge || key) continue;
      const line = lines.get(road)!;
      const s = line.stations[i]!;
      const axis = roadWidth(road) / 2 - road.forward * laneWidth(road);
      const island = {
        p: [p[0] + s.nx * axis, p[1] + s.nz * axis] as Point,
        yaw: Math.atan2(s.nz, s.nx),
        road,
        half: refuge.shift * 0.95,
        y: road.profileHeights![Math.min(i, road.points.length - 2)]!.at(i === road.points.length - 1 ? -1 : 0)!,
      };
      refuges.set(p, island);
      const cell = tileKey(Math.floor(island.p[0] / 20), Math.floor(island.p[1] / 20));
      refugeCells.set(cell, [...(refugeCells.get(cell) ?? []), island]);
    }
  function refugesNear([x, z]: Point) {
    const [u, v] = [Math.floor(x / 20), Math.floor(z / 20)];
    return [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => refugeCells.get(tileKey(u + a, v + b)) ?? []));
  }
  // Half the length of the walking gap, and the length of each kerbed part.
  const refugeGap = 1.5,
    refugeLength = 3.2;
  function blocked(p: Point, yaw: number) {
    const islands = refugesNear(p);
    if (!islands.length) return false;
    const y = surface.height(p);
    return islands.some((island) => {
      if (Math.abs(island.y - y) > levelGap) return false;
      for (const f of [-1.9, -0.6, 0.6, 1.9])
        for (const r of [-0.8, 0.8]) {
          const { ahead, right } = local(move(p, yaw, f, r), island.p, island.yaw);
          if (Math.abs(right) < island.half - 0.1 && Math.abs(ahead) > refugeGap && Math.abs(ahead) < refugeGap + refugeLength - 0.2) return true;
        }
      return false;
    });
  }

  const pathIndex = createPathIndex(separate);
  // Clear width between the edge of a carriageway and a path along it.
  function pathBeside(line: Line, at: number, side: number, half: number) {
    if (/^motorway/.test(line.road.kind ?? "")) return;
    const p = pointAt(line, at, side * half);
    const k = indexAt(line, at);
    const yaw = bearing(line.road.points[k]!, line.road.points[k + 1]!);
    let best: { gap: number; width: number } | undefined;
    for (const s of pathIndex.near(p)) {
      if (Math.abs(Math.cos(s.yaw - yaw)) < 0.85) continue;
      const { ahead: along, right } = local(p, s.a, s.yaw);
      if (along < -1 || along > s.length + 1) continue;
      const foot = move(s.a, s.yaw, along);
      const out = local(foot, p, yaw).right * side;
      const gap = Math.abs(right) - s.path.width / 2;
      if (out > 0 && gap < 8 && gap < (best?.gap ?? Infinity)) best = { gap: Math.max(0, gap), width: s.path.width };
    }
    return best;
  }

  // Any part of a carriageway on this level, including corners and tapers.
  function onAsphalt(x: number, z: number, y: number, margin: number) {
    if (inFillet(x, z, y)) return true;
    return surface.near(x, z).some((s) => {
      const along = ahead(s, x, z);
      if (along < -margin || along > s.length + margin || Math.abs(heightOn(s, clamp(along, 0, s.length)) - y) > levelGap) return false;
      const across = Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux);
      if (across > s.half + 4) return false;
      const line = lines.get(s.road)!;
      return across < halfAt(line, clamp(line.stations[s.i]!.at + along, 0, line.length)) + margin;
    });
  }
  const signalPoints = roads.flatMap((r) => (r.crossings ?? []).filter((c) => signalCrossings.has(c.node)).map((c) => r.points[c.index]!));
  const signalCells = new Map<string, Point[]>();
  for (const p of signalPoints) {
    const key = tileKey(Math.floor(p[0] / 10), Math.floor(p[1] / 10));
    signalCells.set(key, [...(signalCells.get(key) ?? []), p]);
  }
  const crossingNear = (p: Point) =>
    [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => signalCells.get(tileKey(Math.floor(p[0] / 10) + a, Math.floor(p[1] / 10) + b))?.some((q) => distance(p, q) < 4)));

  function build(i: number, j: number): TileMesh {
    const layers: TileMesh["layers"] = {
      asphalt: [], shared: [], paving: [], cycle: [], kerb: [], gravel: [], verge: [], concrete: [], ceiling: [], island: [], water: [], paint: [],
    };
    const rails: TileMesh["rails"] = [],
      posts: TileMesh["posts"] = [];
    const inside = (x: number, z: number) => Math.floor(x / tileSize) === i && Math.floor(z / tileSize) === j;
    const tri = (out: number[], a: Xyz, b: Xyz, c: Xyz) => out.push(...a, ...b, ...c);
    const quad = (out: number[], a: Xyz, b: Xyz, c: Xyz, d: Xyz) => out.push(...a, ...b, ...c, ...c, ...d, ...a);
    const lift = (p: Point, about: number, by: number): Xyz => [p[0], surface.level(p[0], p[1], about) + by, p[1]];
    const grid = new Map<string, number>();
    const corner = (u: number, v: number) => {
      const key = tileKey(u, v);
      let y = grid.get(key);
      if (y === undefined) grid.set(key, (y = groundAt(u * step, v * step).y));
      return y;
    };
    // Height of the terrain triangles themselves, not of the finer source.
    const onMesh = (x: number, z: number) => {
      const [u, v] = [Math.floor(x / step), Math.floor(z / step)];
      const [s, t] = [x / step - u, z / step - v];
      const [b, c] = [corner(u + 1, v), corner(u, v + 1)];
      if (s + t <= 1) return corner(u, v) * (1 - s - t) + b * s + c * t;
      return corner(u + 1, v + 1) * (s + t - 1) + b * (1 - t) + c * (1 - s);
    };
    // The foot of a bank rests on the ground. Towards another carriageway the
    // strip between both stays level instead of forming a gully.
    const foot = (p: Point, about: number, bank: Section, own: Road[]): Xyz => {
      const beside = surface.near(...p).some((s) => {
        if (own.includes(s.road) || s.road.bridge || s.road.tunnel) return false;
        const along = clamp(ahead(s, ...p), 0, s.length);
        return Math.hypot(p[0] - s.x - along * s.ux, p[1] - s.z - along * s.uz) < s.half + 3.5 && Math.abs(heightOn(s, along) - about) < 1;
      });
      if (beside) return lift(p, about, bank.from);
      const y = onMesh(...p);
      return Math.abs(y - about) < 3.5 ? [p[0], y - 0.04, p[1]] : lift(p, about, bank.to);
    };
    const tile = tiles.get(tileKey(i, j));

    function strip(out: number[], line: Line, from: number, to: number, left: number, right: number, by: number, step = 5) {
      const cuts = [from];
      for (const s of line.stations) if (s.at > from + 0.01 && s.at < to - 0.01) cuts.push(s.at);
      cuts.push(to);
      for (let k = 1; k < cuts.length; k++) {
        const n = Math.max(1, Math.ceil((cuts[k]! - cuts[k - 1]!) / step));
        for (let m = 0; m < n; m++) {
          const a = cuts[k - 1]! + ((cuts[k]! - cuts[k - 1]!) * m) / n + 1e-7,
            b = cuts[k - 1]! + ((cuts[k]! - cuts[k - 1]!) * (m + 1)) / n - 1e-7;
          const [ya, yb] = [roadHeight(line, a), roadHeight(line, b)];
          quad(
            out,
            lift(pointAt(line, a, left), ya, by),
            lift(pointAt(line, a, right), ya, by),
            lift(pointAt(line, b, right), yb, by),
            lift(pointAt(line, b, left), yb, by),
          );
        }
      }
    }
    const mine = (line: Line, a: number, b: number) => inside(...pointAt(line, (a + b) / 2, 0));

    for (const line of tile?.roads ?? []) {
      const { road } = line;
      const motorway = road.kind === "motorway";
      const shoulder = hasShoulder(road) ? 2.5 : 0;
      const plain = road.kind === "living_street";
      // Slices of at most 4 m, cut at every shape point.
      const cuts: number[] = [];
      for (let k = 1; k < line.stations.length; k++) {
        const a = line.stations[k - 1]!.at,
          b = line.stations[k]!.at;
        const n = Math.max(1, Math.ceil((b - a) / 4));
        for (let m = 0; m < n; m++) cuts.push(a + ((b - a) * m) / n);
      }
      cuts.push(line.length);
      for (let k = 1; k < cuts.length; k++) {
        const a = cuts[k - 1]! + 1e-7,
          b = cuts[k]! - 1e-7;
        if (b <= a || !mine(line, a, b)) continue;
        const [ya, yb] = [roadHeight(line, a), roadHeight(line, b)];
        const [ha, hb] = [halfAt(line, a), halfAt(line, b)];
        // A crowned road needs a vertex on the axis for the height blend.
        for (const side of [-1, 1])
          quad(
            plain ? layers.shared : layers.asphalt,
            lift(pointAt(line, a, 0), ya, 0),
            lift(pointAt(line, a, side * ha), ya, 0),
            lift(pointAt(line, b, side * hb), yb, 0),
            lift(pointAt(line, b, 0), yb, 0),
          );
        for (const side of [-1, 1]) edge(line, a, b, side, shoulder, plain);
        if (road.tunnel) tube(line, a, b, shoulder);
        if (isRaised(road)) deck(line, a, b, shoulder);
      }
      paintRoad(line, shoulder);
    }

    // Everything beyond the edge of the carriageway, clipped to the part
    // that no other road or junction corner occupies.
    function edge(line: Line, a: number, b: number, side: number, shoulder: number, plain: boolean) {
      const { road } = line;
      const free = (at: number) => {
        const y = roadHeight(line, at);
        const [x, z] = pointAt(line, at, side * (halfAt(line, at) + 0.04));
        return !covered(x, z, y, road) && !inFillet(x, z, y);
      };
      let [from, to] = [a, b];
      const [fa, fb] = [free(a), free(b)];
      if (!fa && !fb) return;
      if (fa !== fb) {
        let [open, shut] = fa ? [a, b] : [b, a];
        for (let k = 0; k < 7; k++) {
          const mid = (open + shut) / 2;
          if (free(mid)) open = mid;
          else shut = mid;
        }
        if (fa) to = open;
        else from = open;
        if (to - from < 0.02) return;
      }
      const mid = (from + to) / 2,
        ym = roadHeight(line, mid),
        hm = halfAt(line, mid);
      const isFree = (o: number, ahead = 0) => {
        const at = clamp(mid + ahead, 0, line.length);
        const [x, z] = pointAt(line, at, side * (halfAt(line, at) + o));
        const y = ahead ? roadHeight(line, at) : ym;
        return !covered(x, z, y, road, -1, -0.15) && !inFillet(x, z, y);
      };
      const sections = withPath(profileOf(road, side, shoulder, plain), pathBeside(line, mid, side, hm));
      let at = 0,
        up = 0;
      const [ya, yb] = [roadHeight(line, from), roadHeight(line, to)];
      const [ha, hb] = [halfAt(line, from), halfAt(line, to)];
      for (const s of sections) {
        let width = s.width;
        while (width > 0.1 && !isFree(at + width)) width -= Math.max(0.1, s.width / 5);
        if (width <= 0.1) break;
        const outer = (p: Point, y: number) => (s.bank ? foot(p, y, s, [road]) : lift(p, y, s.to));
        const p = [
          lift(pointAt(line, from, side * (ha + at)), ya, up),
          lift(pointAt(line, from, side * (ha + at)), ya, s.from),
          outer(pointAt(line, from, side * (ha + at + width)), ya),
          lift(pointAt(line, to, side * (hb + at)), yb, up),
          lift(pointAt(line, to, side * (hb + at)), yb, s.from),
          outer(pointAt(line, to, side * (hb + at + width)), yb),
        ] as const;
        if (Math.abs(up - s.from) > 1e-3) quad(layers.kerb, p[0], p[1], p[4], p[3]);
        quad(layers[s.layer], p[1], p[2], p[5], p[4]);
        at += width;
        up = s.to;
        if (width < s.width - 0.01) break;
      }
      const rail = isRaised(road) || (road.kind === "motorway" && side > 0) || (/^(motorway|trunk)/.test(road.kind ?? "") && side < 0 && road.profile?.directionSource === "oneway");
      const [x, z] = pointAt(line, mid, side * hm);
      // Where a ramp leaves, the rail begins well behind the tip of the gore.
      const gore = !isRaised(road) && [-9, -5, 5, 9].some((ahead) => !isFree(shoulder + 0.8, ahead));
      if (rail && !road.tunnel && !gore && isFree(shoulder + 0.8) && to - from > 0.6) {
        const o = shoulder + (isRaised(road) ? 1.35 : 0.75);
        const p = pointAt(line, from, side * (ha + o)),
          q = pointAt(line, to, side * (hb + o));
        const [pa, pb] = [lift(p, ya, 0)[1], lift(q, yb, 0)[1]];
        const length = distance(p, q);
        rails.push({ p: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], y: (pa + pb) / 2, yaw: bearing(p, q), length: length + 0.02, pitch: Math.atan2(pb - pa, length) });
      } else if (road.setting === "rural" && !road.tunnel && !rail && roadRank(road) > 0 && Math.floor(from / 50) !== Math.floor((to + (to >= line.length - 0.01 ? 0 : 0.0001)) / 50)) {
        const p = pointAt(line, to, side * (hb + 0.75));
        if (isFree(1)) posts.push({ p, y: lift(p, yb, 0)[1], yaw: bearing(pointAt(line, from, 0), pointAt(line, to, 0)) + (side < 0 ? Math.PI : 0) });
      }
    }

    function tube(line: Line, a: number, b: number, shoulder: number) {
      const [ya, yb] = [roadHeight(line, a), roadHeight(line, b)];
      const clear = 4.9;
      for (const side of [-1, 1]) {
        const o = (at: number) => side * (halfAt(line, at) + shoulder + 0.95);
        const [p, q] = [pointAt(line, a, o(a)), pointAt(line, b, o(b))];
        if (covered(...p, ya, line.road, -1, 0) || covered(...q, yb, line.road, -1, 0)) continue;
        quad(layers.concrete, lift(p, ya, -0.3), lift(p, ya, clear), lift(q, yb, clear), lift(q, yb, -0.3));
      }
      const w = halfAt(line, (a + b) / 2) + shoulder + 0.95;
      quad(layers.ceiling, lift(pointAt(line, a, -w), ya, clear), lift(pointAt(line, a, w), ya, clear), lift(pointAt(line, b, w), yb, clear), lift(pointAt(line, b, -w), yb, clear));
      for (const [at, y, end] of [[a, ya, a < 0.01], [b, yb, b > line.length - 0.01]] as const) {
        if (!end) continue;
        const next = continuation(line.road, at === a ? 0 : 1);
        if (next?.road.tunnel) continue;
        const [l, r] = [pointAt(line, at, -w - 2), pointAt(line, at, w + 2)];
        quad(layers.concrete, lift(l, y, clear - 0.05), lift(r, y, clear - 0.05), lift(r, y, clear + 1.3), lift(l, y, clear + 1.3));
      }
    }
    function deck(line: Line, a: number, b: number, shoulder: number) {
      const [ya, yb] = [roadHeight(line, a), roadHeight(line, b)];
      const w = halfAt(line, (a + b) / 2) + shoulder + 1.6;
      const at = (p: Point, y: number): Xyz => [p[0], y, p[1]];
      const [l0, r0, l1, r1] = [pointAt(line, a, -w), pointAt(line, a, w), pointAt(line, b, -w), pointAt(line, b, w)];
      const depth = 0.95;
      quad(layers.concrete, at(l0, ya + 0.12), at(l0, ya - depth), at(l1, yb - depth), at(l1, yb + 0.12));
      quad(layers.concrete, at(r0, ya + 0.12), at(r0, ya - depth), at(r1, yb - depth), at(r1, yb + 0.12));
      quad(layers.ceiling, at(l0, ya - depth), at(r0, ya - depth), at(r1, yb - depth), at(l1, yb - depth));
      // Piers, where nothing passes underneath.
      if (Math.floor(a / 28) === Math.floor(b / 28) || line.length < 45) return;
      const [x, z] = pointAt(line, b, 0);
      const ground = surface.ground([x, z]);
      if (yb - ground < 4) return;
      for (const s of surface.near(x, z)) {
        const along = ahead(s, x, z);
        if (s.road !== line.road && !s.road.bridge && along > -4 && along < s.length + 4 && Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux) < s.half + 3) return;
      }
      const yaw = bearing(pointAt(line, a, 0), [x, z]);
      const wide = Math.max(1.4, w * 0.62);
      const c = [[-0.6, -wide], [-0.6, wide], [0.6, wide], [0.6, -wide]].map(([f, r]) => move([x, z], yaw, f!, r!));
      c.forEach((p, k) => {
        const q = c[(k + 1) % 4]!;
        quad(layers.concrete, at(p, ground - 3), at(p, yb - depth), at(q, yb - depth), at(q, ground - 3));
      });
    }

    function paintRoad(line: Line, shoulder: number) {
      const { road } = line;
      const paint = layers.paint;
      const half = roadWidth(road) / 2,
        width = laneWidth(road);
      const oneWay = road.profile?.directionSource === "oneway";
      const rank = roadRank(road);
      const lay = 0.012;
      const visible = (at: number, offset: number) => {
        const y = roadHeight(line, at);
        const [x, z] = pointAt(line, at, offset);
        for (const s of surface.near(x, z)) {
          if (s.road === road || roadRank(s.road) < rank) continue;
          const along = ahead(s, x, z);
          if (along < 0 || along > s.length) continue;
          const across = Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux);
          if (across > s.half + 0.4 || Math.abs(heightOn(s, along) - y) > levelGap) continue;
          return false;
        }
        return true;
      };
      const axisOffset = half - road.forward * width;
      const swing = (at: number) => (road.refuges ? refugeShift(road, pointAt(line, at, 0)) : 0);
      function dashes(base: number, w: number, on: number, off: number, from = 0, to = line.length, way = oneWay ? 0 : Math.sign(Math.round((base - axisOffset) * 20))) {
        const period = on + off;
        for (let at = Math.floor(from / period) * period; at < to; at += period) {
          let a = Math.max(from, at);
          const end = Math.min(to, at + on);
          while (a < end - 0.05) {
            const b = Math.min(end, a + (road.refuges ? 1.5 : 4));
            const offset = base + way * swing((a + b) / 2);
            if (mine(line, a, b) && visible(a + 0.05, offset) && visible(b - 0.05, offset)) strip(paint, line, a, b, offset - w / 2, offset + w / 2, lay, 4);
            a = b;
          }
        }
      }
      // Stations of the lines where traffic waits, for solid lines ahead.
      const waits = (road.controls ?? []).filter((c) => !c.implicit).map((c) => ({ at: line.stations[c.index]!.at, reverse: c.reverse }));
      if (road.marked && !road.roundabout && road.kind !== "living_street") {
        const [on, off] = /^(motorway|trunk)$/.test(road.kind ?? "") ? [6, 12] : road.setting === "rural" ? [4, 8] : [3, 6];
        for (let k = 1; k < road.lanes; k++) {
          const offset = k * width - half;
          const axis = !oneWay && k === road.lanes - road.forward;
          const solid = waits
            .filter((w) => axis || (w.reverse ? k < road.lanes - road.forward : k > road.lanes - road.forward) || oneWay)
            .map((w) => (w.reverse ? [w.at, w.at + 22] : [w.at - 22, w.at]))
            .map(([a, b]) => [clamp(a!, 0, line.length), clamp(b!, 0, line.length)] as const);
          // Four lanes, or two against one out of town: nobody may cross here.
          if (axis && (road.lanes > 3 || (road.lanes === 3 && road.setting === "rural" && !road.refuges))) {
            for (const o of [-0.13, 0.13]) dashes(offset + o, 0.12, 4, 0);
            continue;
          }
          // The axis splits into two solid lines around a refuge.
          if (axis && road.refuges) {
            let start = 0;
            for (let at = 0; at < line.length; at += 1.5) {
              const b = Math.min(line.length, at + 1.5);
              if (swing((at + b) / 2) < 0.08) continue;
              if (at > start) dashes(offset, 0.14, on, off, start, at, 0);
              for (const w of [-1, 1]) dashes(offset, 0.12, 4, 0, at, b, w);
              start = b;
            }
            dashes(offset, 0.14, on, off, start, line.length, 0);
            continue;
          }
          // A broad line sets a bus lane apart. It opens before a junction.
          const reverse = k < road.lanes - road.forward;
          const own = (reverse ? [road.lanes - road.forward - 1 - k, road.lanes - road.forward - k] : [k - 1, k].map((n) => n - (road.lanes - road.forward)));
          const buses = road.busLanes?.[reverse ? "backward" : "forward"];
          if (!axis && buses && own.some((n) => buses.includes(n)) && !own.every((n) => buses.includes(n))) {
            const [a, b] = busLine(road, line, reverse);
            dashes(offset, 0.25, 4, 0, a, b);
            dashes(offset, 0.25, 1.5, 1.5, 0, a);
            dashes(offset, 0.25, 1.5, 1.5, b, line.length);
            continue;
          }
          let at = 0;
          for (const [a, b] of [...solid].sort((p, q) => p[0] - q[0])) {
            if (a > at) dashes(offset, 0.14, on, off, at, a);
            dashes(offset, 0.14, 4, 0, Math.max(at, a), b);
            at = Math.max(at, b);
          }
          dashes(offset, 0.14, on, off, at, line.length);
        }
      }
      // Edge lines out of town, where there is no kerb to follow.
      if (road.setting !== "urban" && road.marked && roadWidth(road) > 4.2)
        for (const side of [-1, 1]) {
          const o = (at: number) => side * (halfAt(line, at) - (shoulder ? 0 : 0.22));
          for (let at = 0; at < line.length - 0.05; at += 4) {
            const b = Math.min(line.length, at + 4);
            if (!mine(line, at, b)) continue;
            const open = [at + 0.02, (at + b) / 2, b - 0.02].every((s) => {
              const [x, z] = pointAt(line, s, side * (halfAt(line, s) + 0.1));
              const y = roadHeight(line, s);
              return !covered(x, z, y, road) && !inFillet(x, z, y);
            });
            const w = shoulder ? 0.13 : 0.07;
            if (open) strip(paint, line, at, b, o((at + b) / 2) - w, o((at + b) / 2) + w, lay, 4);
          }
        }
      paintBus(line);
      for (const s of road.profile?.sides ?? [])
        if (s.lane && !road.tunnel) {
          const side = Math.sign(s.offset);
          for (let a = 0; a < line.length - 0.05; a += s.lane === "advisory" ? 2 : 3) {
            const b = Math.min(line.length, a + (s.lane === "advisory" ? 1 : 3));
            if (!mine(line, a, b)) continue;
            const o = side * halfAt(line, (a + b) / 2);
            const [x, z] = pointAt(line, (a + b) / 2, o + side * 0.1);
            const y = roadHeight(line, (a + b) / 2);
            if (!covered(x, z, y, road) && !inFillet(x, z, y)) strip(paint, line, a, b, o - 0.08, o + 0.08, lay);
          }
        }
      const at = (index: number) => line.stations[index]!.at;
      for (const c of road.controls ?? []) {
        const s = at(c.index);
        if (c.implicit || !inside(...pointAt(line, s, 0))) continue;
        const lanes = c.reverse ? (road.profile?.directionSource === "shared" ? 1 : road.lanes - road.forward) : road.forward;
        const [l, r] = c.reverse ? [-half + 0.12, -half + lanes * width - 0.12] : [half - lanes * width + 0.12, half - 0.12];
        const [a, b] = c.reverse ? [s, s + 0.5] : [s - 0.5, s];
        if (a < 0 || b > line.length) continue;
        if (!c.yield) strip(paint, line, a, b, l, r, lay);
        else for (let o = l; o < r - 0.2; o += 0.75) strip(paint, line, a, b, o, Math.min(r, o + 0.5), lay);
      }
      for (const c of road.crossings ?? []) {
        const s = at(c.index);
        if (!inside(...pointAt(line, s, 0)) || s < 2 || s > line.length - 2) continue;
        if (c.zebra) for (const o of zebraOffsets(road)) strip(paint, line, s - 2, s + 2, o - 0.25, o + 0.25, lay);
        else if (signalCrossings.has(c.node) && !pathIndex.cycleCrossing(road.points[c.index]!))
          for (const e of [-2, 2])
            for (let o = -half + 0.2; o < half - 0.3; o += 0.7) strip(paint, line, s + e - 0.06, s + e + 0.06, o, o + 0.5, lay);
      }
      for (const { point, yaw, paths, scale } of laneArrows(road)) {
        if (!inside(...point)) continue;
        const y = surface.height(point, road);
        const bar = (p: Point, heading: number, from: number, to: number, w: number, tip = w) => {
          const c = [move(p, heading, from, -w / 2), move(p, heading, from, w / 2), move(p, heading, to, tip / 2), move(p, heading, to, -tip / 2)].map((q) => lift(q, y, lay));
          quad(paint, c[0]!, c[1]!, c[2]!, c[3]!);
        };
        bar(point, yaw, -2.6, 0.08, 0.16);
        for (const path of paths) {
          const heading = yaw + path;
          const length = path === 0 ? 1.5 : 0.85 * scale;
          bar(point, heading, -0.08, length, 0.16);
          bar(move(point, heading, length), heading, 0, 0.95 * scale, 0.62 * scale, 0.02);
        }
      }
    }

    // "BUS" along the lane, read in the direction of travel.
    function paintBus(line: Line) {
      const { road } = line;
      if (!road.busLanes || line.length < 14) return;
      const [w, half, spacing] = [laneWidth(road), roadWidth(road) / 2, 70];
      const letters: Point[][][] = [
        [[[0, 0], [0, 1], [0.7, 1], [0.9, 0.88], [0.9, 0.64], [0.7, 0.52], [0, 0.52]], [[0.7, 0.52], [1, 0.38], [1, 0.14], [0.75, 0], [0, 0]]],
        [[[0, 1], [0, 0.18], [0.25, 0], [0.75, 0], [1, 0.18], [1, 1]]],
        [[[1, 0.84], [0.75, 1], [0.25, 1], [0, 0.84], [0, 0.66], [0.25, 0.53], [0.75, 0.47], [1, 0.34], [1, 0.16], [0.75, 0], [0.25, 0], [0, 0.16]]],
      ];
      for (const reverse of [false, true]) {
        const count = reverse ? road.lanes - road.forward : road.forward;
        for (const lane of road.busLanes[reverse ? "backward" : "forward"] ?? []) {
          const offset = (reverse ? -1 : 1) * (half - w * (count - lane - 0.5));
          const n = Math.max(1, Math.round(line.length / spacing));
          for (let m = 0; m < n; m++) {
            const at = (line.length * (m + 0.5)) / n;
            const p = pointAt(line, at, offset);
            if (!inside(...p)) continue;
            const y = roadHeight(line, at);
            const yaw = bearing(pointAt(line, at - 1, offset), pointAt(line, at + 1, offset)) + (reverse ? Math.PI : 0);
            const size = 0.62;
            letters.forEach((strokes, l) => {
              for (const stroke of strokes)
                for (let k = 1; k < stroke.length; k++) {
                  const [a, b] = [stroke[k - 1]!, stroke[k]!].map(([u, v]) => move(p, yaw, (v - 0.5) * 3, (l - 1) * (size + 0.24) + (u - 0.5) * size)) as [Point, Point];
                  const heading = bearing(a, b);
                  // Lengthwise strokes look thin from the driver's seat.
                  const t = 0.07 + 0.07 * Math.abs(Math.sin(heading - yaw));
                  const c = [move(a, heading, -0.04, -t), move(a, heading, -0.04, t), move(b, heading, 0.04, t), move(b, heading, 0.04, -t)].map((q) => lift(q, y, 0.012));
                  quad(layers.paint, c[0]!, c[1]!, c[2]!, c[3]!);
                }
            });
          }
        }
      }
    }
    for (const { p, yaw, half, y } of refuges.values()) {
      if (!inside(...p)) continue;
      for (const way of [0, Math.PI]) {
        // Straight sides and a round nose towards the traffic.
        const heading = yaw + way;
        const nose = Array.from({ length: 7 }, (_, k): Point => {
          const t = -Math.PI / 2 + (k * Math.PI) / 6;
          return move(p, heading, refugeGap + refugeLength - half + Math.cos(t) * half, Math.sin(t) * half);
        });
        const ring = [move(p, heading, refugeGap, -half), ...nose, move(p, heading, refugeGap, half)];
        const centre = move(p, heading, refugeGap + refugeLength / 2);
        const inner = (q: Point): Point => {
          const { ahead: a, right: r } = local(q, centre, heading);
          return move(centre, heading, a * 0.92, r * 0.76);
        };
        ring.forEach((q, k) => {
          const n = ring[(k + 1) % ring.length]!;
          quad(layers.kerb, lift(q, y, -0.03), lift(q, y, 0.14), lift(n, y, 0.14), lift(n, y, -0.03));
          quad(layers.kerb, lift(q, y, 0.14), lift(inner(q), y, 0.15), lift(inner(n), y, 0.15), lift(n, y, 0.14));
          tri(layers.paving, lift(inner(q), y, 0.15), lift(inner(n), y, 0.15), lift(centre, y, 0.15));
        });
      }
    }

    drawPaths(pathIndex.tile(i, j), layers, {
      inside,
      ground: onMesh,
      road(x, z, about) {
        let best: { gap: number; y: number } | undefined;
        for (const s of surface.near(x, z)) {
          if (s.road.bridge || s.road.tunnel) continue;
          const along = clamp(ahead(s, x, z), 0, s.length);
          const y = heightOn(s, along);
          if (Math.abs(y - about) > levelGap) continue;
          const gap = Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) - s.half;
          if (gap < (best?.gap ?? Infinity)) best = { gap, y };
        }
        return best && { gap: best.gap, y: surface.level(x, z, best.y) };
      },
      asphalt: (x, z, y, margin) => onAsphalt(x, z, y, margin),
      signalled: (p) => crossingNear(p),
    });

    for (const { p, r, y } of tile?.discs ?? [])
      for (let k = 0; k < 14; k++) {
        const [a, b] = [(k * Math.PI) / 7, ((k + 1) * Math.PI) / 7];
        tri(layers.asphalt, lift(p, y, -0.004), lift(move(p, a, r), y, -0.004), lift(move(p, b, r), y, -0.004));
      }
    for (const f of tile?.fillets ?? []) {
      const { points, corner, centre, height: y, a, b } = f;
      const c = lift(corner, y, -0.002);
      const sections = cornerProfile(a, b);
      for (let k = 1; k < points.length; k++) {
        const [p, q] = [points[k - 1]!, points[k]!];
        tri(layers.asphalt, c, lift(p, y, -0.002), lift(q, y, -0.002));
        const m: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const toward = (s: Point, o: number): Point => {
          const t = Math.min(1, o / f.radius);
          return [s[0] + (centre[0] - s[0]) * t, s[1] + (centre[1] - s[1]) * t];
        };
        if (covered(...toward(m, 0.1), y)) continue;
        let at = 0,
          up = 0;
        for (const s of sections) {
          if (at >= f.radius - 0.05 || covered(...toward(m, at + s.width), y, undefined, -1, -0.1)) break;
          const [p0, p1, q0, q1] = [toward(p, at), toward(p, at + s.width), toward(q, at), toward(q, at + s.width)];
          if (Math.abs(up - s.from) > 1e-3) quad(layers.kerb, lift(p0, y, up), lift(p0, y, s.from), lift(q0, y, s.from), lift(q0, y, up));
          const outer = (p: Point) => (s.bank ? foot(p, y, s, [a.road, b.road]) : lift(p, y, s.to));
          quad(layers[s.layer], lift(p0, y, s.from), outer(p1), outer(q1), lift(q0, y, s.from));
          at += s.width;
          up = s.to;
        }
      }
    }
    for (const { p, ring, y } of tile?.islands ?? []) {
      const size = Math.min(...ring.map((q) => distance(p, q)));
      ring.forEach((q, k) => {
        const n = ring[(k + 1) % ring.length]!;
        const towards = (s: Point, by: number): Point => {
          const d = distance(s, p);
          return [s[0] + ((p[0] - s[0]) * by) / d, s[1] + ((p[1] - s[1]) * by) / d];
        };
        const [q1, n1] = [towards(q, Math.min(0.5, size / 2)), towards(n, Math.min(0.5, size / 2))];
        quad(layers.kerb, lift(q, y, -0.05), lift(q, y, 0.13), lift(n, y, 0.13), lift(n, y, -0.05));
        quad(layers.kerb, lift(q, y, 0.13), lift(q1, y, 0.13), lift(n1, y, 0.13), lift(n, y, 0.13));
        tri(layers.island, lift(q1, y, 0.13), lift(n1, y, 0.13), lift(p, y, 0.13 + Math.min(1.1, size * 0.07)));
      });
    }
    return { layers, ground: groundMesh(i, j, layers.water), rails, posts };
  }

  // Carriageways of a divided road have no pavement towards the other half.
  const medians = new Set<Road>();
  for (const road of roads) {
    if (road.profile?.directionSource !== "oneway" || !road.name || road.roundabout) continue;
    const line = lines.get(road)!;
    const [x, z] = pointAt(line, line.length / 2, 0);
    const i = indexAt(line, line.length / 2);
    const yaw = bearing(road.points[i]!, road.points[i + 1]!);
    if (
      surface.near(x, z).some((s) => {
        if (s.road === road || s.road.name !== road.name || s.road.profile?.directionSource !== "oneway") return false;
        const along = ahead(s, x, z);
        const side = (s.x - x) * Math.cos(yaw) + (s.z - z) * Math.sin(yaw);
        return along > -5 && along < s.length + 5 && side < 0 && s.ux * Math.sin(yaw) - s.uz * Math.cos(yaw) < -0.8;
      })
    )
      medians.add(road);
  }

  // The short links through the median have none on either side.
  const links = new Set<Road>();
  for (const road of roads)
    if (
      lines.get(road)!.length < 32 &&
      [road.nodeIds![0]!, road.nodeIds!.at(-1)!].every((n) => arms.get(n)!.some((a) => medians.has(a.road)))
    )
      links.add(road);
  const inMedian = (road: Road, side: number) => links.has(road) || (medians.has(road) && side < 0);

  // What lies beside a carriageway, from its edge outwards.
  type Section = { layer: Layer; width: number; from: number; to: number; bank?: true };
  function profileOf(road: Road, side: number, shoulder: number, plain: boolean): Section[] {
    if (road.tunnel) return [...(shoulder ? [{ layer: "asphalt" as const, width: shoulder, from: 0, to: 0 }] : []), { layer: "kerb", width: 0.95, from: 0.14, to: 0.14 }];
    if (isRaised(road))
      return [...(shoulder ? [{ layer: "asphalt" as const, width: shoulder, from: 0, to: 0 }] : []), { layer: "kerb", width: 0.15, from: 0.12, to: 0.12 }, { layer: "paving", width: 1.45, from: 0.12, to: 0.12 }];
    const bank: Section = { layer: "verge", width: 3.6, from: 0, to: -0.75, bank: true };
    if (shoulder) return [{ layer: "asphalt", width: side > 0 ? shoulder : 0.8, from: 0, to: -0.02 }, { layer: "gravel", width: 0.9, from: -0.02, to: -0.06 }, { ...bank, from: -0.06 }];
    if (road.setting !== "urban") return [{ layer: "gravel", width: 0.8, from: -0.01, to: -0.04 }, { ...bank, from: -0.04 }];
    if (plain) return [{ layer: "kerb", width: 0.2, from: 0.02, to: 0.02 }, { ...bank, from: 0.02 }];
    if (road.kind === "service") return [{ layer: "kerb", width: 0.12, from: 0.03, to: 0.03 }, { ...bank, from: 0.03 }];
    if (road.roundabout && side < 0) return [];
    const sections: Section[] = [{ layer: "kerb", width: 0.15, from: 0.11, to: 0.11 }];
    // A tagged side is the only one that has a facility. Untagged streets
    // in town usually have a pavement on both sides.
    const tagged = road.profile?.sides;
    const own = tagged?.filter((s) => Math.sign(s.offset) === side) ?? [];
    const lane = own.find((s) => s.lane);
    if (lane) sections.unshift({ layer: "asphalt", width: lane.width, from: 0, to: 0 });
    for (const s of own) if (!s.lane) sections.push({ layer: s.kind === "cycleway" ? "cycle" : "paving", width: s.width, from: 0.11, to: 0.11 });
    if (inMedian(road, side)) return [...sections, bank];
    const beside = road.beside?.[side > 0 ? "right" : "left"];
    if (!beside && (!tagged || (!own.length && !tagged.some((s) => s.kind === "sidewalk")))) sections.push({ layer: "paving", width: 1.8, from: 0.11, to: 0.11 });
    sections.push({ layer: "kerb", width: 0.08, from: 0.11, to: 0.11 }, { ...bank, from: 0.11 });
    return sections;
  }
  // Level ground from the kerb to a path along the street. The path itself is
  // drawn on top, so the pavement assumed for untagged streets gives way.
  function withPath(sections: Section[], path: { gap: number; width: number } | undefined) {
    const bank = sections.at(-1);
    if (!path || bank?.layer !== "verge") return sections;
    let used = 0;
    const kept: Section[] = [];
    for (const s of sections.slice(0, -1)) {
      if (s.layer === "paving" && used + s.width > path.gap + 0.3) continue;
      kept.push(s);
      used += s.width;
    }
    const flat = Math.max(0.1, path.gap + path.width - used);
    const level = bank.from > 0.1 ? 0.07 : bank.from;
    return [...kept, { layer: "verge" as const, width: flat, from: level, to: level }, { ...bank, from: level }];
  }
  function cornerProfile(a: Arm, b: Arm) {
    // The corner belongs to the right side of one arm and the left of the other.
    const of = (arm: Arm, side: number) => {
      const oneWay = arm.road.profile?.directionSource === "oneway";
      const shoulder = arm.road.kind === "motorway" || (arm.road.kind === "trunk" && oneWay) ? 0.8 : 0;
      return profileOf(arm.road, side * arm.step, shoulder, arm.road.kind === "living_street");
    };
    const [p, q] = [of(a, 1), of(b, -1)];
    if (inMedian(a.road, a.step)) return p;
    if (inMedian(b.road, -b.step)) return q;
    const total = (s: Section[]) => s.reduce((n, x) => n + (x.layer === "verge" ? 0 : x.width), 0);
    return total(p) >= total(q) ? p : q;
  }

  // The solid part of the line beside a bus lane ends before the stop line.
  function busLine(road: Road, line: Line, reverse: boolean): [number, number] {
    const open = Math.min(20, line.length / 3);
    const ends = degree(arms.get(road.nodeIds![reverse ? 0 : road.nodeIds!.length - 1]!)!) > 2;
    if (!ends) return [0, line.length];
    return reverse ? [open, line.length] : [0, line.length - open];
  }

  // Terrain on a 5 m grid that yields to the roads crossing it.
  const step = 5;
  function groundAt(x: number, z: number) {
    const natural = surface.ground([x, z]);
    // The coarse grid blurs the road into the slope beside it, so the ground
    // near the road is a guess. The detailed ground is right up to the verge.
    const detail = surface.detail([x, z]);
    const range = 17 - 11 * detail;
    let sum = 0,
      total = 0,
      strongest = 0,
      cap = Infinity,
      floor = -Infinity,
      nearest = Infinity;
    for (const s of surface.near(x, z)) {
      const along = clamp(ahead(s, x, z), 0, s.length);
      const gap = Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) - s.half - 3 - (hasShoulder(s.road) ? 2.5 * detail : 0);
      const y = heightOn(s, along);
      if (s.road.tunnel) {
        if (gap < 2 && ahead(s, x, z) >= 0 && ahead(s, x, z) <= s.length) floor = Math.max(floor, y + 5.9);
        continue;
      }
      if (s.road.bridge) {
        if (gap < 1) cap = Math.min(cap, y - 1.1);
        continue;
      }
      nearest = Math.min(nearest, gap);
      if (gap >= range) continue;
      const w = gap <= 0 ? 1 : (1 - gap / range) ** 2 * (1 + (2 * gap) / range);
      // Deep enough below the carriageway that no triangle cuts through it.
      // Beside it that would leave a ditch, so the ground comes up again.
      const dip = 0.6 - 0.48 * detail * clamp(gap + 3, 0, 1);
      strongest = Math.max(strongest, w);
      sum += w * w * w * (y - dip);
      total += w * w * w;
      if (gap < 0.5) cap = Math.min(cap, y - dip + 0.05);
    }
    let y = total ? natural * (1 - strongest) + (strongest * sum) / total : natural;
    if (floor > y) y = floor;
    return { y: Math.min(y, cap), nearest };
  }
  function groundMesh(i: number, j: number, water: number[]) {
    const n = tileSize / step;
    const positions: number[] = [],
      index: number[] = [],
      wild: number[] = [];
    const [x0, z0] = [i * tileSize, j * tileSize];
    for (let v = 0; v <= n; v++)
      for (let u = 0; u <= n; u++) {
        const [x, z] = [x0 + u * step, z0 + v * step];
        const g = groundAt(x, z);
        positions.push(x, g.y, z);
        wild.push(clamp((g.nearest - 6) / 12, 0, 1));
      }
    const vertex = (k: number) => [positions[k * 3]!, positions[k * 3 + 1]!, positions[k * 3 + 2]!] as const;
    // Leave holes where a road passes through a slope, such as a portal.
    const blocks = (a: number, b: number, c: number) => {
      const p = [vertex(a), vertex(b), vertex(c)];
      const [x, y, z] = [0, 1, 2].map((k) => (p[0]![k]! + p[1]![k]! + p[2]![k]!) / 3) as [number, number, number];
      const [low, high] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
      let lowest: number | undefined;
      for (const s of surface.near(x, z)) {
        const along = ahead(s, x, z);
        if (along < -2 || along > s.length + 2 || Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux) > s.half + 1.8) continue;
        const road = heightOn(s, along);
        if (high > road + 0.05 && low < road + 4.8 && y > road - 0.3) lowest = Math.min(lowest ?? Infinity, road);
      }
      return lowest;
    };
    // A hole is wider than the road. Below it lies a sunken floor, with banks
    // up to the ground on both sides, but not across the road.
    const holes: { corners: number[]; floor: number }[] = [];
    const face = (...corners: [number, number, number]) => {
      const road = blocks(...corners);
      if (road === undefined) index.push(...corners);
      else holes.push({ corners, floor: road - 0.45 });
    };
    const overRoad = (x: number, z: number, floor: number) =>
      surface.near(x, z).some((s) => {
        const along = ahead(s, x, z);
        return along > -2 && along < s.length + 2 && Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux) < s.half + 0.6 && Math.abs(heightOn(s, along) - floor) < 1.5;
      });
    for (let v = 0; v < n; v++)
      for (let u = 0; u < n; u++) {
        const a = v * (n + 1) + u;
        const [b, c, d] = [a + 1, a + n + 1, a + n + 2];
        face(a, c, b);
        face(b, c, d);
      }
    const edges = new Set(holes.flatMap(({ corners: [a, b, c] }) => [a + ":" + b, b + ":" + c, c + ":" + a]));
    const add = (k: number, y: number) => {
      positions.push(positions[k * 3]!, y, positions[k * 3 + 2]!);
      wild.push(wild[k]!);
      return wild.length - 1;
    };
    for (const { corners, floor } of holes) {
      const sunk = (k: number) => Math.min(positions[k * 3 + 1]!, floor);
      index.push(...corners.map((k) => add(k, sunk(k))));
      for (const [k, a] of corners.entries()) {
        const b = corners[(k + 1) % 3]!;
        if (edges.has(b + ":" + a) || overRoad((positions[a * 3]! + positions[b * 3]!) / 2, (positions[a * 3 + 2]! + positions[b * 3 + 2]!) / 2, floor)) continue;
        const [p, q, r, s] = [add(a, positions[a * 3 + 1]!), add(b, positions[b * 3 + 1]!), add(a, sunk(a)), add(b, sunk(b))];
        // Seen from the hole, so wound towards its inside.
        index.push(p, q, s, p, s, r);
      }
    }
    const cell = 10;
    for (let x = x0; x < x0 + tileSize; x += cell)
      for (let z = z0; z < z0 + tileSize; z += cell) {
        const level = waterLevel(terrain, [x + cell / 2, z + cell / 2]);
        if (level === undefined) continue;
        const at = (p: number, q: number): Xyz => [p, waterLevel(terrain, [p, q]) ?? level, q];
        water.push(...at(x, z), ...at(x, z + cell), ...at(x + cell, z), ...at(x + cell, z), ...at(x, z + cell), ...at(x + cell, z + cell));
      }
    return { positions, index, wild };
  }
  // The ground, or the deck of a bridge for what was seen to stand on one.
  function footing(x: number, z: number) {
    let y = groundAt(x, z).y;
    for (const s of surface.near(x, z)) {
      if (!s.road.bridge) continue;
      const along = ahead(s, x, z);
      if (along < -0.5 || along > s.length + 0.5 || Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) > s.half + 4) continue;
      const deck = heightOn(s, clamp(along, 0, s.length)) + 0.1;
      if (deck - y < 9) y = Math.max(y, deck);
    }
    return y;
  }
  return { build, groundAt, footing, paved, blocked, onRefuge: (p: Point) => refugesNear(p).some((r) => distance(r.p, p) < 9) };
}
export type RoadMesher = ReturnType<typeof createRoadMesher>;
