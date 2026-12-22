import { distance, mapPoint } from "../algorithms/roads/geometry.ts";
import { refugeShift, roadWidth } from "../algorithms/roads/lanes.ts";
import type { MapData, Road } from "../data/roads.ts";
import type { Observation, Traffic } from "../data/traffic.ts";
import { collectArms, assignLimits, assignSettings, isPublicRoad, keepMedians, typicalWidth } from "./roads.ts";
import { placeControls } from "./controls.ts";
import { observedPriority, planSigns, type PlacedSign } from "./signPlan.ts";
import { solveElevation } from "./elevation.ts";
import { findWater } from "./water.ts";
import { applyRoadside, layPaths, type RoadsideSource } from "./roadside.ts";
import { createSurface } from "./surface.ts";
import { surveyedHeights, surveyedRoad, type Survey } from "./survey.ts";
import { groundHeight, waterLevel, packTerrain, terrainSpacing, type PackedTerrain, type Terrain } from "./terrain.ts";

export type RegensburgFile = {
  version: string;
  roads: Road[];
  routing: NonNullable<MapData["routing"]>;
  paths: NonNullable<MapData["paths"]>;
  terrain: PackedTerrain;
  signs: PlacedSign[];
  observations: Observation[];
  lamps: [number, number][];
};

// Leave a margin around the roads so the horizon never ends at the last one.
const margin = 1100;

function cropTerrain(city: MapData, roads: Road[], survey: Survey): { terrain: Terrain; still: Uint8Array } {
  const [ox, oz] = city.origin!;
  let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { points } of roads)
    for (const [x, z] of points) {
      west = Math.min(west, x);
      east = Math.max(east, x);
      north = Math.min(north, z);
      south = Math.max(south, z);
    }
  const left = Math.max(0, Math.floor(ox + (west - margin) / terrainSpacing));
  const right = Math.min(city.heights[0]!.length, Math.ceil(ox + (east + margin) / terrainSpacing));
  const top = Math.max(0, Math.floor(oz + (north - margin) / terrainSpacing));
  const bottom = Math.min(city.heights.length, Math.ceil(oz + (south + margin) / terrainSpacing));
  const columns = right - left,
    rows = bottom - top;
  const heights = new Float32Array(columns * rows);
  const still = new Uint8Array(columns * rows);
  const measured = surveyedHeights(survey, city.heights);
  for (let j = 0; j < rows; j++) {
    const from = (top + j) * survey.columns + left;
    heights.set(measured.subarray(from, from + columns), j * columns);
    still.set(survey.still.subarray(from, from + columns), j * columns);
  }
  const water = new Float32Array(columns * rows).fill(NaN);
  return { terrain: { columns, rows, spacing: terrainSpacing, origin: [ox - left, oz - top], heights, water }, still };
}

const round = (n: number, digits: number) => Number(n.toFixed(digits));

// Turn the OSM and Mapillary snapshot into the drivable map. Everything the
// sources do not contain is derived here once, so it can be reviewed and
// tested instead of being guessed again while driving.
export function buildRegensburg(source: MapData, traffic: Traffic, roadside: RoadsideSource, version: string, survey: Survey) {
  const roads: Road[] = structuredClone(source.roads).filter(isPublicRoad);
  const { terrain, still } = cropTerrain(source, roads, survey);
  assignSettings(roads);
  function widen(road: Road, width: number) {
    const profile = road.profile!;
    const grow = (width - roadWidth(road)) / 2;
    profile.width = round(width, 2);
    for (const side of profile.sides ?? []) side.offset = round(side.offset + Math.sign(side.offset) * grow, 2);
  }
  for (const road of roads) {
    // Repeated points have no direction and break lane geometry.
    for (let i = road.points.length - 1; i > 0; i--)
      if (distance(road.points[i]!, road.points[i - 1]!) < 0.05 && road.points.length > 2 && !road.controls && !road.crossings) {
        road.points.splice(i, 1);
        road.nodeIds!.splice(i, 1);
      }
    if (road.profile!.widthSource === "default") widen(road, typicalWidth(road));
  }
  const narrowed = keepMedians(roads);
  for (const [road, width] of narrowed) widen(road, width);
  assignLimits(roads);
  const added = applyRoadside(roads, roadside);
  const byId = new Map(roads.map((r) => [r.id, r]));
  const photos = observedPriority(traffic.signs, byId, collectArms(roads));
  const { approaches, arms } = placeControls(roads, photos);
  const { signs, dropped } = planSigns(roads, traffic, approaches, arms);

  const natural: Terrain = { ...terrain, heights: terrain.heights.slice() };
  findWater(terrain, { ...source, roads }, still);
  const measured = new Map(roads.map((road) => [road, surveyedRoad(survey, road)]));
  const { profiles, crossings } = solveElevation(
    roads,
    (p) => groundHeight(natural, p),
    (p) => waterLevel(terrain, p),
    (road, at) => measured.get(road)?.(at),
  );
  roads.forEach((road, i) => (road.profileHeights = profiles[i]!.map((s) => s.map((h) => round(h, 2)))));
  for (const road of roads) road.points = road.points.map(([x, z]) => [round(x, 2), round(z, 2)]);

  const paths = layPaths(
    roadside.paths,
    roads,
    createSurface(roads, terrain),
    terrain,
    (road, p) => roadWidth(road) / 2 + refugeShift(road, p),
  );

  const kept = new Set(roads.flatMap((r) => r.nodeIds!));
  const observations: Observation[] = [];
  const at = (p: [number, number]) => ({ lat: 49.028 - p[1] / 111195, lng: 12.13 + p[0] / 72945 });
  const seen = new Map<number, Observation>();
  for (const road of roads)
    for (const c of road.controls ?? []) {
      if (c.source !== "osm") continue;
      const known = seen.get(c.node!);
      const way = { way: road.id, reverse: c.reverse };
      if (known) known.ways!.push(way);
      else {
        const o: Observation = {
          id: String(c.node),
          ...at(road.points[c.index]!),
          category: c.stop ? "stop" : c.yield ? "give_way" : "signal_node",
          value: c.stop ? "stop" : c.yield ? "give_way" : "traffic_signals",
          source: "osm_node",
          ways: [way],
        };
        seen.set(c.node!, o);
        observations.push(o);
      }
    }
  for (const o of traffic.observations)
    if (o.source === "osm_node" && kept.has(Number(o.id)) && (o.category === "crossing" || o.category === "mini_roundabout"))
      observations.push(o);

  const routing = source.routing!;
  const file: RegensburgFile = {
    version,
    roads,
    routing: {
      ways: Object.fromEntries(Object.entries(routing.ways).filter(([id]) => byId.has(Number(id)))),
      restrictions: routing.restrictions.filter((r) => byId.has(r.from) && byId.has(r.to)),
      unsupported: routing.unsupported.filter((u) => (u.kind === "way" ? byId.has(u.id) : u.wayIds?.some((id) => byId.has(id)))),
    },
    paths,
    terrain: packTerrain(terrain),
    signs: signs.map((s) => ({ ...s, lat: round(s.lat, 7), lng: round(s.lng, 7), heading: s.heading === null ? null : round(s.heading, 1) })),
    observations,
    lamps: traffic.lamps.map((l) => mapPoint(l)).map(([x, z]) => [round(x, 1), round(z, 1)]),
  };
  return { file, report: { dropped, crossings, approaches, added, narrowed: narrowed.size } };
}
