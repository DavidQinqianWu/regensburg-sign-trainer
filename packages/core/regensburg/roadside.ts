import { bearing, clamp, delta, distance, move } from "../algorithms/roads/geometry.ts";
import { metres, pathType, roadWidth } from "../algorithms/roads/lanes.ts";
import type { Beside, Point, Refuge, Road, SeparatePath, Tags } from "../data/roads.ts";
import { collectArms, roadRank } from "./roads.ts";
import { heightOn, levelGap, type Surface } from "./surface.ts";
import { waterLevel, type Terrain } from "./terrain.ts";

/** Details beside the carriageway, from scripts/import/roadside.ts. */
export type RoadsideSource = {
  timestamp: string;
  paths: { id: number; tags: Tags; points: Point[] }[];
  ways: Record<number, Tags>;
  crossings: Record<number, Tags>;
};

// "yes|yes|designated" lists the lanes from left to right as seen by the
// driver. Some lists also contain cycle lanes, which the lane count omits.
function reserved(tags: Tags, suffix: string, lanes: number) {
  const list = (key: string) => tags[key + ":lanes" + suffix]?.split("|");
  const bikes = list("bicycle"),
    vehicles = list("vehicle") ?? list("motor_vehicle");
  for (const key of ["bus", "psv", "access"]) {
    let values = list(key)?.map((v) => (key === "access" ? /\b(bus|psv)\b/.test(v) : v === "designated"));
    if (!values?.includes(true)) continue;
    if (values.length > lanes)
      values = values.filter((bus, i) => bus || !(bikes?.[i] === "designated" && (vehicles?.[i] ?? "no") === "no"));
    if (values.length !== lanes) continue;
    const found = values.flatMap((bus, i) => (bus ? [i] : []));
    // A lane that carries every direction of traffic cannot be a bus lane.
    if (found.length < lanes) return found;
  }
}
export function busLanes(road: Road, tags: Tags): Road["busLanes"] {
  if (tags.oneway === "-1") return;
  if (road.profile?.directionSource === "oneway") {
    const forward = reserved(tags, "", road.forward) ?? reserved(tags, ":forward", road.forward);
    return forward && { forward };
  }
  const forward = reserved(tags, ":forward", road.forward);
  const backward = reserved(tags, ":backward", road.lanes - road.forward);
  return forward || backward ? { ...(forward && { forward }), ...(backward && { backward }) } : undefined;
}

function besides(tags: Tags): Road["beside"] {
  const at = (side: "left" | "right"): Beside | undefined => {
    const value = tags["sidewalk:" + side] ?? tags["sidewalk:both"] ?? tags.sidewalk;
    if (value === "separate") return "separate";
    const other = side === "left" ? "right" : "left";
    return value === "no" || value === "none" || value === other ? "no" : undefined;
  };
  let [left, right] = [at("left"), at("right")];
  if (tags.oneway === "-1") [left, right] = [right, left];
  return left || right ? { ...(left && { left }), ...(right && { right }) } : undefined;
}

function markCycleLanes(road: Road, tags: Tags) {
  for (const s of road.profile?.sides ?? []) {
    if (s.kind !== "cycleway") continue;
    const right = s.offset > 0 !== (tags.oneway === "-1");
    const key = "cycleway:" + (right ? "right" : "left");
    const has = (suffix: string) => tags[key + suffix] ?? tags["cycleway:both" + suffix] ?? tags["cycleway" + suffix];
    if (has("") === "lane") s.lane = has(":lane") === "advisory" ? "advisory" : "exclusive";
  }
}

// An island on the axis of a road with traffic in both directions. A pair of
// one-way carriageways already has its gap in the map.
function placeRefuges(roads: Road[], crossings: RoadsideSource["crossings"]) {
  const arms = collectArms(roads);
  let count = 0;
  for (const road of roads)
    for (const c of road.crossings ?? []) {
      if (crossings[c.node]?.["crossing:island"] !== "yes") continue;
      if (road.profile?.directionSource === "oneway" || road.lanes < 2 || road.bridge || road.tunnel) continue;
      const p = road.points[c.index]!;
      if (arms.get(c.node)!.length > 2) continue;
      // A way ending at the crossing shares it with the next way.
      if (road.refuges?.some((r) => distance(r.p, p) < 6)) continue;
      // Walk along the road in both directions until the swing has ended.
      const reached = new Set<Road>([road]);
      let clear = Infinity;
      for (const start of arms.get(c.node)!) {
        let [arm, run] = [start, 0];
        while (run < 25) {
          reached.add(arm.road);
          const next = arm.road.points[arm.index + arm.step];
          if (!next) break;
          run += distance(arm.road.points[arm.index]!, next);
          const index = arm.index + arm.step;
          const node = arm.road.nodeIds![index]!;
          const here = arms.get(node)!;
          if (here.length > 2) {
            clear = Math.min(clear, run);
            break;
          }
          const on = here.find((a) => !(a.road === arm.road && a.index === index && a.step === -arm.step));
          if (!on) break;
          arm = on;
        }
      }
      if (clear < 5) continue;
      const refuge: Refuge = { p, shift: Number((0.8 * clamp(clear / 12, 0.4, 1)).toFixed(2)) };
      for (const r of reached) (r.refuges ??= []).push(refuge);
      count++;
    }
  return count;
}

export function applyRoadside(roads: Road[], source: RoadsideSource) {
  let buses = 0;
  for (const road of roads) {
    const tags = source.ways[road.id];
    if (!tags) continue;
    const lanes = busLanes(road, tags);
    if (lanes) {
      road.busLanes = lanes;
      buses++;
    }
    const beside = besides(tags);
    if (beside) road.beside = beside;
    markCycleLanes(road, tags);
  }
  return { buses, refuges: placeRefuges(roads, source.crossings) };
}

const loose = /^(gravel|fine_gravel|compacted|ground|dirt|earth|grass|unpaved|pebblestone|sand|mud|woodchips)$/;
function describe({ id, tags }: RoadsideSource["paths"][number]): Omit<SeparatePath, "points"> | undefined {
  // Paths indoors, on bridges and in tunnels have no ground to lie on.
  if ([tags.tunnel, tags.bridge, tags.indoor, tags.covered].some((v) => v && v !== "no")) return;
  if (tags.area === "yes" || tags.informal === "yes" || ["no", "private"].includes(tags.access ?? "")) return;
  if (tags.level && tags.level !== "0") return;
  const kind = pathType(tags) ?? "sidewalk";
  const split = kind === "shared" && tags.segregated === "yes";
  const parts = [metres(tags["cycleway:width"]), metres(tags["footway:width"])];
  const width =
    metres(tags.width) ??
    (split ? (parts[0] ?? 1.6) + (parts[1] ?? 1.8) : ({ sidewalk: 1.9, cycleway: 2, shared: 2.5 })[kind]);
  return {
    id,
    kind,
    width: clamp(width, 1.2, 5),
    ...(split && { split: 1 as const }),
    ...(loose.test(tags.surface ?? (tags.highway === "path" && !tags.segregated && kind === "sidewalk" ? "ground" : "")) && { loose: true }),
    ...(kind !== "sidewalk" && /dashes|surface|yes/.test(tags["crossing:markings"] ?? "") && { marked: true }),
  };
}

// Fit the mapped paths to the carriageways, whose width is mostly an
// estimate: a path that runs along a street stays outside its kerb.
export function layPaths(source: RoadsideSource["paths"], roads: Road[], surface: Surface, terrain: Terrain, halfAt: (road: Road, p: Point) => number) {
  const near = 32;
  const paths: SeparatePath[] = [];
  for (const raw of source) {
    const info = describe(raw);
    if (!info) continue;
    const samples: { p: Point; yaw: number }[] = [];
    for (let i = 1; i < raw.points.length; i++) {
      const [a, b] = [raw.points[i - 1]!, raw.points[i]!];
      const length = distance(a, b);
      if (length < 0.05) continue;
      const yaw = bearing(a, b);
      if (!samples.length) samples.push({ p: a, yaw });
      const n = Math.ceil(length / 5);
      for (let k = 1; k <= n; k++) samples.push({ p: move(a, yaw, (length * k) / n), yaw });
    }
    let cycleSide = 0;
    const offsets = samples.map(({ p: [x, z], yaw }): Point | undefined => {
      if (waterLevel(terrain, [x, z]) !== undefined) return;
      const level = surface.ground([x, z]);
      let gap = Infinity,
        push: Point = [0, 0];
      for (const s of surface.near(x, z)) {
        const along = clamp((x - s.x) * s.ux + (z - s.z) * s.uz, 0, s.length);
        const across = (x - s.x) * -s.uz + (z - s.z) * s.ux;
        const d = Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz);
        if (Math.abs(heightOn(s, along) - level) > levelGap + 1.5) continue;
        const half = halfAt(s.road, [s.x + along * s.ux, s.z + along * s.uz]);
        const road = bearing([0, 0], [s.ux, s.uz]);
        const parallel = Math.abs(Math.cos(delta(yaw, road))) > 0.85;
        const beside = parallel && Math.abs(d - Math.abs(across)) < 0.01;
        if (d - half < gap) {
          gap = d - half;
          push = [0, 0];
          if (beside && Math.abs(across) > half * 0.4) {
            const more = half + 0.2 + info.width / 2 - Math.abs(across);
            const side = Math.sign(across);
            if (more > 0) push = [-s.uz * side * more, s.ux * side * more];
          }
        }
        // The cycle half usually lies next to the carriageway.
        if (beside && d - half < 8) cycleSide -= Math.sign(across) * Math.sign(Math.cos(yaw - road)) * (1 + roadRank(s.road));
      }
      return gap < near ? push : undefined;
    });
    const { split, ...rest } = info;
    const add = (points: Point[]) => {
      if (points.length < 2) return;
      paths.push({ ...rest, ...(split && { split: cycleSide < 0 ? -1 : 1 }), points: simplify(points) });
    };
    let run: Point[] = [];
    samples.forEach(({ p }, i) => {
      const own = offsets[i];
      if (!own) {
        add(run);
        run = [];
        return;
      }
      // Ease in and out of a shifted stretch, but never fall short of it.
      const around = [i - 1, i, i + 1].map((k) => offsets[k] ?? own);
      const ease = [0, 1].map((k) => (around[0]![k]! + 2 * own[k]! + around[2]![k]!) / 4) as Point;
      const shift = Math.hypot(...own) > Math.hypot(...ease) ? own : ease;
      run.push([p[0] + shift[0], p[1] + shift[1]]);
    });
    add(run);
  }
  accompany(roads, paths, surface);
  return paths;
}

// Drop points on a straight line and round to centimetres.
function simplify(points: Point[]) {
  const out = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [out.at(-1)!, points[i]!, points[i + 1]!];
    const length = distance(a, c);
    const off = length ? Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / length : 1;
    if (off > 0.04 || distance(a, b) > 40) out.push(b);
  }
  out.push(points.at(-1)!);
  return out.map((p): Point => [Number(p[0].toFixed(2)), Number(p[1].toFixed(2))]);
}

// Streets with a steady cycle path beside them, so that a turning driver can
// meet a cyclist who rides straight on.
function accompany(roads: Road[], paths: SeparatePath[], surface: Surface) {
  const found = new Map<Road, { left: Map<number, number>; right: Map<number, number> }>();
  for (const path of paths) {
    if (path.kind === "sidewalk" || path.loose) continue;
    const inner = path.split ? path.split * path.width * 0.27 : 0;
    for (let i = 1; i < path.points.length; i++) {
      const [a, b] = [path.points[i - 1]!, path.points[i]!];
      const length = distance(a, b),
        yaw = bearing(a, b);
      for (let at = 1; at < length; at += 2) {
        const [x, z] = move(a, yaw, at, inner);
        for (const s of surface.near(x, z)) {
          const along = (x - s.x) * s.ux + (z - s.z) * s.uz;
          const across = (x - s.x) * -s.uz + (z - s.z) * s.ux;
          if (along < 0 || along > s.length || Math.abs(across) > s.half + 7 || Math.abs(across) < s.half) continue;
          if (Math.abs(Math.cos(yaw - bearing([0, 0], [s.ux, s.uz]))) < 0.95) continue;
          if (!found.has(s.road)) found.set(s.road, { left: new Map(), right: new Map() });
          const key = s.i * 1000 + Math.floor(along / 2);
          found.get(s.road)![across > 0 ? "right" : "left"].set(key, Math.abs(across));
        }
      }
    }
  }
  for (const road of roads) {
    const sides = found.get(road);
    if (!sides) continue;
    let length = 0;
    for (let i = 1; i < road.points.length; i++) length += distance(road.points[i - 1]!, road.points[i]!);
    for (const side of ["left", "right"] as const) {
      const offsets = [...sides[side].values()].sort((a, b) => a - b);
      if (offsets.length * 2 < length * 0.75 || length < 6) continue;
      const [low, mid, high] = [0.1, 0.5, 0.9].map((q) => offsets[Math.floor(q * (offsets.length - 1))]!) as [number, number, number];
      if (high - low < 1.2 && mid < roadWidth(road) / 2 + 6) (road.cyclePath ??= {})[side] = Number(mid.toFixed(2));
    }
  }
}
