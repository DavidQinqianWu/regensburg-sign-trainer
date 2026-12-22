import { roadLimit } from "../algorithms/roads/roadRules.ts";
import { bearing, distance } from "../algorithms/roads/geometry.ts";
import type { Point, Road, SpeedRule } from "../data/roads.ts";

// Yards, parking aisles and private drives are not part of a driving test.
// Without them the kerbs of the public streets stay unbroken.
const minor = new Set([
  "driveway",
  "parking_aisle",
  "parking",
  "drive-through",
  "emergency_access",
  "slipway",
  "delivery",
  "access",
]);
const closed = new Set(["private", "no", "customers", "delivery", "permit"]);
export function isPublicRoad(road: Road) {
  if (road.kind === "pedestrian" || !road.nodeIds || road.points.length < 2)
    return false;
  if (minor.has(road.rules?.service ?? "")) return false;
  return !(road.kind === "service" && closed.has(road.rules?.access ?? ""));
}

const lane: Record<string, number> = {
  motorway: 3.75,
  trunk: 3.5,
  primary: 3.5,
  secondary: 3.3,
  tertiary: 3.15,
  unclassified: 2.9,
  residential: 2.75,
  living_street: 2.5,
  service: 2.75,
};
const single: Record<string, number> = {
  motorway_link: 4.75,
  trunk_link: 4.5,
  primary_link: 4.25,
  secondary_link: 4,
  tertiary_link: 4,
  service: 3.6,
};
// Most ways have no surveyed width. Use the usual German lane width for the
// road class instead of one width for alleys and motorways alike.
export function typicalWidth(road: Road) {
  const kind = road.kind ?? "";
  if (road.roundabout && road.lanes === 1) return 5.5;
  if (road.lanes === 1 && single[kind]) return single[kind];
  const width = lane[kind.replace("_link", "")] ?? 3;
  return road.lanes === 1 ? Math.max(3.4, width) : width * road.lanes;
}

const ranks: Record<string, number> = {
  motorway: 7,
  trunk: 6,
  primary: 5,
  secondary: 4,
  tertiary: 3,
  unclassified: 1,
  residential: 1,
  living_street: 0,
  service: 0,
};
export const roadRank = (road: Road) =>
  ranks[(road.kind ?? "").replace("_link", "")] ?? 0;

function tagged(road: Road): Road["setting"] {
  const kind = road.kind ?? "";
  if (/^motorway/.test(kind)) return "motorway";
  const type = road.rules?.["maxspeed:type"] ?? road.rules?.["zone:maxspeed"] ?? "";
  if (/rural/.test(type)) return "rural";
  if (/urban|zone|bicycle/.test(type)) return "urban";
  if (kind === "residential" || kind === "living_street") return "urban";
  const { limit } = roadLimit(road);
  if (limit === null) return /^trunk/.test(kind) ? "rural" : undefined;
  return limit > 60 ? "rural" : "urban";
}

// Untagged roads take the setting of the streets they connect to.
export function assignSettings(roads: Road[]) {
  const at = new Map<number, Road[]>();
  for (const road of roads) {
    road.setting = tagged(road);
    for (const n of road.nodeIds!) {
      if (!at.has(n)) at.set(n, []);
      at.get(n)!.push(road);
    }
  }
  for (let pass = 0; pass < 12; pass++) {
    const found: [Road, Road["setting"]][] = [];
    for (const road of roads) {
      if (road.setting) continue;
      let urban = 0,
        rural = 0;
      for (const n of road.nodeIds!)
        for (const other of at.get(n)!) {
          if (other.setting === "urban") urban++;
          if (other.setting === "rural") rural++;
        }
      if (urban || rural) found.push([road, urban >= rural ? "urban" : "rural"]);
    }
    if (!found.length) break;
    for (const [road, setting] of found) road.setting = setting;
  }
  for (const road of roads) road.setting ??= "rural";
}

function rule(road: Road, reverse: boolean): SpeedRule {
  const tags = road.rules ?? {};
  if (road.kind === "living_street" || tags.maxspeed === "walk")
    return { limit: 7, zone: road.kind === "living_street", source: "osm" };
  const { limit } = roadLimit(road, reverse);
  const zone =
    limit === 30 &&
    (/zone/.test(tags["maxspeed:type"] ?? tags["zone:maxspeed"] ?? "") ||
      road.kind === "residential");
  if (limit !== null) return { limit, ...(zone && { zone }), source: "osm" };
  if (tags.maxspeed === "none") return { limit: null, source: "osm" };
  if (road.setting === "motorway") return { limit: null, source: "inferred" };
  return { limit: road.setting === "urban" ? 50 : 100, source: "inferred" };
}
export function assignLimits(roads: Road[]) {
  for (const road of roads)
    road.limits = { forward: rule(road, false), backward: rule(road, true) };
}
export const limitOf = (road: Road, reverse: boolean) =>
  reverse ? road.limits!.backward : road.limits!.forward;

// Insert shape points and keep everything that refers to an index in step.
export type Insertion = { segment: number; t: number; node: number };
export function insertPoints(road: Road, insertions: Insertion[]) {
  const ordered = [...insertions].sort((a, b) => a.segment - b.segment || a.t - b.t);
  const points: Point[] = [],
    nodeIds: number[] = [],
    moved: number[] = [];
  road.points.forEach((p, i) => {
    moved[i] = points.length;
    points.push(p);
    nodeIds.push(road.nodeIds![i]!);
    const next = road.points[i + 1];
    for (const { segment, t, node } of ordered) {
      if (segment !== i || !next) continue;
      points.push([p[0] + (next[0] - p[0]) * t, p[1] + (next[1] - p[1]) * t]);
      nodeIds.push(node);
    }
  });
  road.points = points;
  road.nodeIds = nodeIds;
  for (const c of road.controls ?? []) c.index = moved[c.index]!;
  for (const c of road.crossings ?? []) c.index = moved[c.index]!;
}

export type Arm = {
  road: Road;
  node: number;
  index: number; // Index of the node in the road.
  step: 1 | -1; // Direction along the points, away from the node.
  yaw: number; // Heading away from the node.
};
export function collectArms(roads: Road[]) {
  const arms = new Map<number, Arm[]>();
  for (const road of roads)
    road.nodeIds!.forEach((node, index) => {
      for (const step of [1, -1] as const) {
        const next = road.points[index + step];
        if (!next || distance(road.points[index]!, next) < 1e-3) continue;
        if (!arms.has(node)) arms.set(node, []);
        arms.get(node)!.push({
          road,
          node,
          index,
          step,
          yaw: bearing(road.points[index]!, next),
        });
      }
    });
  return arms;
}
// Traffic may drive away from the node along this arm, or towards it.
export const leaves = ({ road, step }: Arm) =>
  road.profile?.directionSource !== "oneway" || step === 1;
export const arrives = ({ road, step }: Arm) =>
  road.profile?.directionSource !== "oneway" || step === -1;
