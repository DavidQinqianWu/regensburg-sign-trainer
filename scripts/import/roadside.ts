import { readFile, writeFile } from "node:fs/promises";
import { AREA } from "#core/config.ts";
import type { Element } from "./osmElements.ts";
import { readRoadside } from "./readRoadside.ts";

// Foot and cycle paths, bus lanes and crossing details from OpenStreetMap.
// Needs no database: `npm run data:roadside`, or pass a saved response.
const area = [AREA.south, AREA.west, AREA.north, AREA.east].join(",");
const query = `[out:json][timeout:90][bbox:${area}];
(way["highway"~"^(footway|cycleway|path)$"];
way["highway"][~"^(access|vehicle|motor_vehicle|bus|psv|bicycle):lanes(:forward|:backward)?$"~"."];
way["highway"][~"^(cycleway|sidewalk)"~"."];
node["highway"="crossing"];);
out body geom;`;
const servers = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

type Response = { osm3s: { timestamp_osm_base: string }; elements: Element[]; remark?: string };

async function load(): Promise<Response> {
  const file = process.argv[2];
  if (file) return JSON.parse(await readFile(file, "utf8"));
  for (const url of servers) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "User-Agent": "osm-roadside-import/1.0" },
        body: new URLSearchParams({ data: query }),
      });
      const result = JSON.parse(await response.text());
      if (result.remark || !result.elements?.length) throw Error(result.remark ?? "empty response");
      return result;
    } catch (e) {
      console.error(new URL(url).host, (e as Error).message.slice(0, 160));
    }
  }
  throw Error("No Overpass server answered");
}

const { osm3s, elements } = await load();
const source = readRoadside(elements, osm3s.timestamp_osm_base);
const text = JSON.stringify(source);
await writeFile("public/roadside.json", text);
console.log({
  timestamp: source.timestamp,
  megabytes: (text.length / 1e6).toFixed(1),
  paths: source.paths.length,
  ways: Object.keys(source.ways).length,
  islands: Object.keys(source.crossings).length,
});
