import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { distance } from "#core/algorithms/roads/geometry.ts";
import { fromUtm, toUtm } from "#core/algorithms/roads/utm.ts";
import type { MapData, Point } from "#core/data/roads.ts";
import { isPublicRoad } from "#core/regensburg/roads.ts";
import { joinSouth } from "#core/regensburg/south.ts";
import { alongCount, roadLength, surveyedHeights } from "#core/regensburg/survey.ts";
import { groundHeight, packRelief, reliefShare, reliefStep, reliefTile, terrainSpacing, type Terrain } from "#core/regensburg/terrain.ts";
import { readRaster } from "./geotiff.ts";
import { openTerrain, packBits, packUnits, type TerrainFile } from "./readTerrain.ts";

// Heights of the ground from the laser scan of the Bavarian survey office:
// `npm run data:terrain -- <folder>`. Needs no database. Squares of 1 km that
// are missing in the folder are downloaded, some 850 MB for the whole map.
const { values, positionals } = parseArgs({ allowPositionals: true, options: { offline: { type: "boolean", default: false } } });
const folder = positionals[0];
if (!folder) throw Error("Usage: npm run data:terrain -- <folder for the DGM1 tiles> [--offline]");
const server = "https://download1.bayernwolke.de/a/dgm/dgm1/";
const credit = "Bayerische Vermessungsverwaltung – www.geodaten.bayern.de (CC BY 4.0)";

const read = async (name: string) => JSON.parse(await readFile("public/" + name, "utf8"));
const none = { signs: [], observations: [], lamps: [] };
const { city } = joinSouth(await read("city.json"), none, { timestamp: "", paths: [], ways: {}, crossings: {} }, await read("south.json")) as { city: MapData };
const [columns, rows] = [city.heights[0]!.length, city.heights.length];
const [ox, oz] = city.origin!;
const toMap = (east: number, north: number): Point => {
  const { lat, lng } = fromUtm(east, north);
  return [(lng - 12.13) * 72945, (49.028 - lat) * 111195];
};
const fromMap = ([x, z]: Point) => toUtm({ lat: 49.028 - z / 111195, lng: 12.13 + x / 72945 });

// Each of the measured metres counts for the nearest sample of the map, so
// a sample is the mean over its cell and no single wall decides it.
const heap = (length: number) => ({ sum: new Float64Array(length), squares: new Float64Array(length), n: new Uint16Array(length) });
const grid = heap(columns * rows);
const add = (h: typeof grid, k: number, y: number) => {
  h.sum[k]! += y;
  h.squares[k]! += y * y;
  h.n[k]!++;
};
const mean = (h: typeof grid, k: number, least: number) => (h.n[k]! < least ? NaN : h.sum[k]! / h.n[k]!);

const { tiles } = (await read("ground/index.json")) as { tiles: [number, number][] };
const [left, right, top, bottom] = [Math.min(...tiles.map((t) => t[0])), Math.max(...tiles.map((t) => t[0])), Math.min(...tiles.map((t) => t[1])), Math.max(...tiles.map((t) => t[1]))];
const per = reliefTile / reliefStep;
const [fineColumns, fineRows] = [(right - left + 1) * per + 1, (bottom - top + 1) * per + 1];
const fine = heap(fineColumns * fineRows);

// The carriageway itself, within 2 m of the line in OpenStreetMap. Decks are
// not part of a ground model.
const roads = city.roads.filter((r) => isPublicRoad(r) && !r.bridge && !r.tunnel && roadLength(r) > 0);
const counts = roads.map((r) => alongCount(roadLength(r)));
const along = heap(counts.reduce((a, b) => a + b, 0));
const spots = new Map<string, { k: number; east: number; north: number }[]>();
let next = 0;
for (const [r, road] of roads.entries()) {
  const step = roadLength(road) / (counts[r]! - 1);
  let [i, before] = [1, 0];
  for (let s = 0; s < counts[r]!; s++, next++) {
    while (i < road.points.length - 1 && before + distance(road.points[i - 1]!, road.points[i]!) < s * step) before += distance(road.points[i - 1]!, road.points[i++]!);
    const [a, b] = [road.points[i - 1]!, road.points[i]!];
    const t = Math.min(1, (s * step - before) / (distance(a, b) || 1));
    const [east, north] = fromMap([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    const keys = new Set([-2, 2].flatMap((u) => [-2, 2].map((v) => Math.floor((east + u) / 1000) + "_" + Math.floor((north + v) / 1000))));
    for (const key of keys) spots.set(key, [...(spots.get(key) ?? []), { k: next, east, north }]);
  }
}

const wanted = new Set<string>();
for (let j = 0; j < rows; j += 20)
  for (let i = 0; i < columns; i += 20) {
    const [east, north] = fromMap([(i - ox) * terrainSpacing, (j - oz) * terrainSpacing]);
    wanted.add(Math.floor(east / 1000) + "_" + Math.floor(north / 1000));
  }

await mkdir(folder, { recursive: true });
async function load(tile: string) {
  const path = join(folder!, tile + ".tif");
  const info = await stat(path).catch(() => undefined);
  if (info) return { path, time: info.mtimeMs };
  if (values.offline) return;
  const response = await fetch(server + tile + ".tif");
  if (response.status === 404) return;
  if (!response.ok) throw Error(`${tile}: the server answered ${response.status}`);
  // A broken download must not look like a finished one.
  await writeFile(path + ".part", Buffer.from(await response.arrayBuffer()));
  await rename(path + ".part", path);
  return { path, time: Date.now() };
}

let newest = 0;
const absent: string[] = [];
const queue = [...wanted].sort();
async function work() {
  for (let tile = queue.shift(); tile; tile = queue.shift()) {
    const found = await load(tile);
    if (!found) {
      absent.push(tile);
      continue;
    }
    newest = Math.max(newest, found.time);
    count(tile, readRaster(await readFile(found.path)));
  }
}
await Promise.all([1, 2, 3, 4].map(work));

function count(tile: string, { west, north, pixel, width, height, data }: ReturnType<typeof readRaster>) {
  // Within one square the projection is a plane to a few centimetres.
  const [a, b, c, d] = [toMap(west, north), toMap(west + width * pixel, north), toMap(west, north - height * pixel), toMap(west + width * pixel, north - height * pixel)];
  for (let r = 0; r < height; r++) {
    const v = (r + 0.5) / height;
    const [x0, z0, x1, z1] = [a[0] + (c[0] - a[0]) * v, a[1] + (c[1] - a[1]) * v, b[0] + (d[0] - b[0]) * v, b[1] + (d[1] - b[1]) * v];
    for (let q = 0; q < width; q++) {
      const y = data[r * width + q]! - 330;
      if (!(y > -100 && y < 900)) continue;
      const u = (q + 0.5) / width;
      const [x, z] = [x0 + (x1 - x0) * u, z0 + (z1 - z0) * u];
      const [i, j] = [Math.round(ox + x / terrainSpacing), Math.round(oz + z / terrainSpacing)];
      if (i >= 0 && j >= 0 && i < columns && j < rows) add(grid, j * columns + i, y);
      const [m, n] = [Math.round(x / reliefStep) - left * per, Math.round(z / reliefStep) - top * per];
      if (m >= 0 && n >= 0 && m < fineColumns && n < fineRows) add(fine, n * fineColumns + m, y);
    }
  }
  for (const s of spots.get(tile) ?? []) {
    const [q, r] = [(s.east - west) / pixel - 0.5, (north - s.north) / pixel - 0.5];
    for (let j = Math.max(0, Math.ceil(r - 2)); j <= Math.min(height - 1, r + 2); j++)
      for (let i = Math.max(0, Math.ceil(q - 2)); i <= Math.min(width - 1, q + 2); i++) {
        const y = data[j * width + i]! - 330;
        if (Math.hypot(i - q, j - r) <= 2 && y > -100) add(along, s.k, y);
      }
  }
}

const cells = columns * rows;
const heights = Float32Array.from({ length: cells }, (_, k) => mean(grid, k, 40));
// Fields and streets are rougher or slope more than the surface of a river.
const still = Uint8Array.from({ length: cells }, (_, k) => {
  if (Number.isNaN(heights[k]!)) return 0;
  return Number(grid.squares[k]! / grid.n[k]! - (grid.sum[k]! / grid.n[k]!) ** 2 < 0.045 ** 2);
});
const timestamp = new Date(newest).toISOString().slice(0, 10);
const file: TerrainFile = {
  source: credit,
  timestamp,
  columns,
  rows,
  heights: packUnits(heights, 10),
  still: packBits(still),
  roads: { ids: roads.map((r) => r.id), counts, heights: packUnits(Float32Array.from(along.sum, (_, k) => mean(along, k, 4)), 100) },
};
const text = JSON.stringify(file);
await writeFile("public/terrain.json", text);

// The finer ground is the difference to the heights the page will have.
const survey = openTerrain(file);
const coarse: Terrain = { columns, rows, spacing: terrainSpacing, origin: [ox, oz], heights: surveyedHeights(survey, city.heights), water: new Float32Array() };
const known = new Set(tiles.map(String));
const relief = packRelief(credit, timestamp, tiles, (p) => {
  const share = reliefShare((i, j) => known.has(i + "," + j), p);
  const y = mean(fine, (p[1] / reliefStep - top * per) * fineColumns + p[0] / reliefStep - left * per, 8);
  return share && !Number.isNaN(y) ? (y - groundHeight(coarse, p)) * share : 0;
});
const small = JSON.stringify(relief);
await writeFile("public/relief.json", small);

let [sum, most, changed] = [0, 0, 0];
heights.forEach((h, k) => {
  if (Number.isNaN(h)) return;
  const by = h + 330 - city.heights[Math.floor(k / columns)]![k % columns]!;
  sum += by;
  most = Math.max(most, Math.abs(by));
  changed++;
});
console.log({
  squares: wanted.size,
  absent,
  megabytes: [text, small].map((t) => (t.length / 1e6).toFixed(2)),
  measured: (changed / cells).toFixed(3),
  meanChange: (sum / changed).toFixed(2),
  largestChange: most.toFixed(1),
  still: still.reduce((a, b) => a + b, 0),
  roads: roads.length,
  alongRoads: counts.reduce((a, b) => a + b, 0),
  unmeasured: along.n.filter((n) => n < 4).length,
  fineTiles: tiles.length,
});
