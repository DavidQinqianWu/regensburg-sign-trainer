import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import {
  AREA,
  MAPILLARY_SIGN_TILE_URL,
  MAPILLARY_TILE_ZOOM,
  MAPILLARY_SIGN_LAYER,
} from "../src/config.ts";
import { codeForMapillaryValue } from "../src/signs.ts";
import { cached, download, type Db } from "./db.ts";
const isInArea = (lat: number, lng: number): boolean =>
  lat >= AREA.south &&
  lat <= AREA.north &&
  lng >= AREA.west &&
  lng <= AREA.east;

export interface Sign {
  properties: Record<string, unknown>;
  id: string;
  value: string;
  /** StVO number, or null when src/signs.ts has no such sign (it is still needed to see a full pole). */
  code: string | null;
  lat: number;
  lng: number;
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

async function signsInTile(
  sql: Db,
  kind: string,
  x: number,
  y: number,
): Promise<Sign[]> {
  const zoom = MAPILLARY_TILE_ZOOM;
  const root =
    kind === "point"
      ? "https://tiles.mapillary.com/maps/vtp/mly_map_feature_point/2"
      : MAPILLARY_SIGN_TILE_URL;
  const bytes = await cached(
    sql,
    `mapillary/${kind}/${zoom}/${x}/${y}`,
    async () => {
      const token = process.env.MAPILLARY_TOKEN;
      if (!token) throw Error("Missing MAPILLARY_TOKEN");
      const result = await download(
        `${root}/${zoom}/${x}/${y}?access_token=${encodeURIComponent(token)}`,
      );
      new VectorTile(new PbfReader(result));
      return result;
    },
  );
  const layer = new VectorTile(new PbfReader(bytes)).layers[kind];
  if (!layer) return []; // empty tile: no signs there

  const signs: Sign[] = [];
  for (let i = 0; i < layer.length; i++) {
    const feature = layer.feature(i);
    const geometry = feature.toGeoJSON(x, y, zoom).geometry;
    if (geometry.type !== "Point") continue;
    const [lng, lat] = geometry.coordinates as [number, number];
    const { id, value } = feature.properties;
    if (!isInArea(lat, lng)) continue;
    signs.push({
      properties: feature.properties,
      id: String(id),
      value: String(value),
      code: kind === "point" ? null : codeForMapillaryValue(String(value)),
      lat,
      lng,
    });
  }
  return signs;
}

export async function allSigns(
  sql: Db,
  kind: string = MAPILLARY_SIGN_LAYER,
): Promise<Sign[]> {
  const byId = new Map<string, Sign>(); // a sign can sit in two tiles
  const tiles = areaTiles(MAPILLARY_TILE_ZOOM);
  for (const { x, y } of tiles)
    for (const sign of await signsInTile(sql, kind, x, y))
      byId.set(sign.id, sign);
  const signs = [...byId.values()];
  console.log(
    `${signs.length} ${kind} features in ${tiles.length} tiles, ${signs.filter((sign) => sign.code).length} in src/signs.ts`,
  );

  return signs;
}
