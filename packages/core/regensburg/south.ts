import type { MapData } from "../data/roads.ts";
import type { Traffic } from "../data/traffic.ts";
import type { RoadsideSource } from "./roadside.ts";
import type { SurroundingsSource } from "./surroundings.ts";

// The valley and the B 16 south of the city, down to Bad Abbach. The photo
// signs of the city database end at its edge, so these signs are inferred
// unless OpenStreetMap maps them.
export type South = {
  timestamp: string;
  city: Pick<MapData, "roads" | "heights"> & { routing: NonNullable<MapData["routing"]> };
  traffic: Traffic;
  roadside: RoadsideSource;
  surroundings: SurroundingsSource;
};

export function joinSouth(city: MapData, traffic: Traffic, roadside: RoadsideSource, south: South) {
  const known = new Set(city.roads.map((r) => r.id));
  const byId = <A extends { id: unknown }>(a: A[], b: A[]) => {
    const ids = new Set(a.map((v) => v.id));
    return [...a, ...b.filter((v) => !ids.has(v.id))];
  };
  const own = city.routing!,
    more = south.city.routing;
  const joined: MapData = {
    ...city,
    roads: [...city.roads, ...south.city.roads.filter((r) => !known.has(r.id))],
    heights: [...city.heights, ...south.city.heights],
    routing: {
      ways: { ...more.ways, ...own.ways },
      restrictions: byId(own.restrictions, more.restrictions),
      unsupported: byId(own.unsupported, more.unsupported),
    },
  };
  return {
    city: joined,
    traffic: {
      signs: byId(traffic.signs, south.traffic.signs),
      observations: byId(traffic.observations, south.traffic.observations),
      lamps: byId(traffic.lamps, south.traffic.lamps),
    },
    roadside: {
      timestamp: south.roadside.timestamp,
      paths: byId(roadside.paths, south.roadside.paths),
      ways: { ...south.roadside.ways, ...roadside.ways },
      crossings: { ...south.roadside.crossings, ...roadside.crossings },
    },
  };
}
