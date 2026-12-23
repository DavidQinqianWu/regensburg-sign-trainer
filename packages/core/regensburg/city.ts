import { approachMap, findDeadEnds } from "../algorithms/roads/approaches.ts";
import { roadNetwork, type Network } from "../algorithms/roads/network.ts";
import type { DirectedEdge } from "../algorithms/roads/routing.ts";
import type { MapData } from "../data/roads.ts";
import type { Traffic } from "../data/traffic.ts";
import type { RegensburgFile } from "./build.ts";
import { withFronts, type FrontsSource, type WallPhotos } from "./fronts.ts";
import type { LandscapeSource } from "./landscape.ts";
import { withModels, type Lod2Source } from "./lod2.ts";
import { createRoadMesher } from "./roadMesh.ts";
import { createSurface } from "./surface.ts";
import type { SurroundingsSource } from "./surroundings.ts";
import { unpackRelief, unpackTerrain, type PackedRelief } from "./terrain.ts";
import type { TreesSource } from "./trees.ts";

// Motor traffic starts on ordinary public streets, not in yards or tunnels
// under buildings, where a car appearing out of nowhere would look odd.
const quiet = new Set(["service", "living_street", "track"]);

export async function loadRegensburg(request: typeof fetch = fetch) {
  const [response, relief] = await Promise.all([request("regensburg.json"), optional<PackedRelief>("relief.json", request)]);
  if (!response.ok) throw Error("Map data unavailable");
  return openRegensburg(await response.json(), relief);
}

// Scenery only. Without it the roads still work, so a failure is no error.
async function optional<A>(name: string, request: typeof fetch) {
  try {
    const response = await request(name);
    return response.ok ? ((await response.json()) as A) : undefined;
  } catch {
    return undefined;
  }
}
export const loadLandscape = (request: typeof fetch = fetch) => optional<LandscapeSource>("landscape.json", request);
export async function loadSurroundings(request: typeof fetch = fetch) {
  const [source, lod2, trees, fronts, photos] = await Promise.all([
    optional<SurroundingsSource>("surroundings.json", request),
    optional<Lod2Source>("lod2.json", request),
    optional<TreesSource>("trees.json", request),
    optional<FrontsSource>("fronts.json", request),
    optional<WallPhotos>("facades/index.json", request),
  ]);
  return source && withFronts({ ...withModels(source, lod2), ...(trees?.tiles?.length && { measured: trees }) }, fronts, photos);
}

export function openRegensburg(file: RegensburgFile, relief?: PackedRelief) {
  const { roads, signs, observations, lamps, version } = file;
  const terrain = { ...unpackTerrain(file.terrain), ...(relief && { relief: unpackRelief(relief) }) };
  for (const road of roads)
    if (!quiet.has(road.kind ?? "")) road.trafficSource = true;
  const city: MapData = {
    roads,
    heights: [
      [330, 330],
      [330, 330],
    ],
    origin: [0, 0],
    routing: file.routing,
    paths: file.paths,
  };
  const traffic: Traffic = { signs, observations, lamps: [] };
  const surface = createSurface(roads, terrain);
  const signalled = new Set(
    observations.filter((o) => o.crossing === "traffic_signals").map((o) => Number(o.id)),
  );
  const mesher = createRoadMesher(roads, surface, terrain, signalled, file.paths);
  const net: Network = { ...roadNetwork(city, surface.height), paved: mesher.paved };
  const limitAt = ({ road, reverse }: DirectedEdge) =>
    (reverse ? road.limits?.backward : road.limits?.forward)?.limit ??
    (road.setting === "motorway" ? 125 : null);
  // Only a tagged limit is evidence. A limit guessed from the kind of road
  // guides the other drivers and the display, but never costs points.
  const scoredLimit = (edge: DirectedEdge) => {
    const rule = edge.reverse
      ? edge.road.limits?.backward
      : edge.road.limits?.forward;
    return rule?.source === "osm" && edge.road.kind !== "living_street"
      ? rule.limit
      : null;
  };
  const ruleAt = ({ road, reverse }: DirectedEdge) =>
    reverse ? road.limits?.backward : road.limits?.forward;
  const model = approachMap(city, traffic, limitAt);
  model.deadEnds = findDeadEnds(model.graph);
  return { city, traffic, terrain, surface, mesher, net, model, lamps, version, scoredLimit, ruleAt };
}
export type Regensburg = ReturnType<typeof openRegensburg>;
