import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import type { Lod2Source } from "#core/regensburg/lod2.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { cityObjects, readCityBuilding } from "./citygml.ts";
import { surveyRoute as route } from "./surveyRoute.ts";
import { measure, selectBuildings, tilesAlong, toLine, type MeasuredPart } from "./readLod2.ts";

// Measured buildings along the surveyed streets. Needs no database:
// `npm run data:lod2 -- <folder>`. Tiles missing in the folder are downloaded
// from the Bavarian survey office, some 300 MB in all.
const { values, positionals } = parseArgs({ allowPositionals: true, options: { reach: { type: "string", default: "260" }, out: { type: "string", default: "public/lod2.json" }, offline: { type: "boolean", default: false } } });
const folder = positionals[0];
const reach = Number(values.reach);
if (!folder || !(reach > 0)) throw Error("Usage: npm run data:lod2 -- <folder for the CityGML tiles> [--reach metres] [--offline]");
const server = "https://download1.bayernwolke.de/a/lod2/citygml/";

await mkdir(folder, { recursive: true });
const parts: MeasuredPart[] = [];
const seen = new Set<string>();
let newest = 0;
for (const tile of tilesAlong(route, reach)) {
  const path = join(folder, tile + ".gml");
  let info = await stat(path).catch(() => undefined);
  if (!info) {
    if (values.offline) throw Error(path + " is missing");
    const response = await fetch(server + tile + ".gml");
    // A square of forest may have no file.
    if (response.status === 404) {
      console.warn(tile, "does not exist on the server");
      continue;
    }
    if (!response.ok || !response.body) throw Error(`${tile}: the server answered ${response.status}`);
    // A broken download must not look like a finished one.
    await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(path + ".part"));
    await rename(path + ".part", path);
    info = await stat(path);
  }
  newest = Math.max(newest, info.mtimeMs);
  let count = 0;
  for await (const xml of cityObjects(createReadStream(path, { encoding: "utf8", highWaterMark: 1 << 20 }))) {
    const building = readCityBuilding(xml);
    // Buildings on the edge are in both tiles.
    if (!building || seen.has(building.id)) continue;
    seen.add(building.id);
    count++;
    for (const m of measure(building)) if (toLine(m.outline[0]!, route) < reach + 400) parts.push(m);
  }
  console.log(tile, (info.size / 1e6).toFixed(0) + " MB", count, "buildings");
}
if (!parts.length) throw Error("No buildings found. Has the format changed?");

const { buildings: osm } = JSON.parse(await readFile("public/surroundings.json", "utf8")) as SurroundingsSource;
const { buildings, matched } = selectBuildings(parts, osm, route, reach);
const source: Lod2Source = { source: "Bayerische Vermessungsverwaltung – www.geodaten.bayern.de (CC BY 4.0)", timestamp: new Date(newest).toISOString().slice(0, 10), buildings };
const text = JSON.stringify(source);
await writeFile(values.out, text);
console.log({ out: values.out, megabytes: (text.length / 1e6).toFixed(2), read: seen.size, kept: buildings.length, matched, walls: count(2), roofs: count(3) });
console.log("The roof colours are gone now, bring them back with: npm run data:aerial -- roofs");

function count(k: 2 | 3) {
  let n = 0;
  for (const b of buildings) for (let i = 0; i < b[6]![k].length; i += b[6]![k][i]! + 1) n++;
  return n;
}
