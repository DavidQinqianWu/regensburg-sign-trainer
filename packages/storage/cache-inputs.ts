import { createHash } from "node:crypto";
import { AREA } from "#core/config.ts";
import { MAPILLARY_TILE_ZOOM } from "./mapillary.ts";

// Shared by the importers and the offline preflight. Query text is part of
// the cache identity, including whitespace and the order of the filters.
export const localFiles = ["questions.json", "roads.json"];
const bbox = "12.115,49.021,12.148,49.036";
export const legacyMap = {
  key: "osm/map/" + bbox,
  url: "https://api.openstreetmap.org/api/0.6/map?bbox=" + bbox,
};

const area = [AREA.south, AREA.west, AREA.north, AREA.east].join(",");
const queries = {
  controls:
    'node["highway"~"^(traffic_signals|give_way|stop|crossing|mini_roundabout|speed_camera|traffic_mirror)$"];node["traffic_sign"];node["traffic_signals"];node["railway"="level_crossing"];node["traffic_calming"];',
  roads:
    'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^(residential|unclassified|living_street|service|road|pedestrian)$"];way["traffic_sign"];',
  lamps: 'node["highway"="street_lamp"];',
  restrictions: 'rel["type"="restriction"];',
};
export const overpassQueries = Object.entries(queries).map(([name, filter]) => {
  const query = `[out:json][timeout:90][bbox:${area}];(${filter});out body geom;`;
  const key =
    "overpass/" + name + "/" + createHash("sha256").update(query).digest("hex");
  return { name, query, key };
});

export const terrainTiles: { key: string; url: string; legacy: boolean }[] = [];
for (let y = 2811; y <= 2814; y++) {
  for (let x = 4369; x <= 4373; x++) {
    const legacy = y === 2812 && [4371, 4372].includes(x);
    terrainTiles.push({
      legacy,
      key: legacy ? "terrain/" + x : "terrain/" + x + "/" + y,
      url: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/${x}/${y}.png`,
    });
  }
}

/** Web Mercator tile numbers (the "slippy map" scheme). */
const tileX = (lng: number, zoom: number): number =>
  Math.floor(((lng + 180) / 360) * 2 ** zoom);

function tileY(lat: number, zoom: number): number {
  const latRad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
      2 ** zoom,
  );
}

function areaTiles(zoom: number): { x: number; y: number }[] {
  const tiles: { x: number; y: number }[] = [];
  for (let x = tileX(AREA.west, zoom); x <= tileX(AREA.east, zoom); x++) {
    for (let y = tileY(AREA.north, zoom); y <= tileY(AREA.south, zoom); y++)
      tiles.push({ x, y });
  }
  return tiles;
}

export function mapillaryTiles(kind: string) {
  const zoom = MAPILLARY_TILE_ZOOM;
  return areaTiles(zoom).map(({ x, y }) => ({
    x,
    y,
    key: `mapillary/${kind}/${zoom}/${x}/${y}`,
  }));
}

export function missingOfflineKeys(present: Set<string>) {
  return [
    legacyMap,
    ...overpassQueries,
    ...terrainTiles,
    ...mapillaryTiles("traffic_sign"),
    ...mapillaryTiles("point"),
  ]
    .map((item) => item.key)
    .filter((key) => !present.has(key));
}
