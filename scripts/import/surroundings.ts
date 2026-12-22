import { readFile, writeFile } from "node:fs/promises";
import { AREA } from "#core/config.ts";
import type { South } from "#core/regensburg/south.ts";
import type { Element } from "./osmElements.ts";
import { joinSurroundings, readSurroundings } from "./readSurroundings.ts";

// Buildings, trees, woods, walls and landmarks from OpenStreetMap.
// Needs no database: `npm run data:surroundings`, or pass saved responses.
const area = [AREA.south, AREA.west, AREA.north, AREA.east].join(",");
const queries = [
  `(way["building"];relation["building"];);`,
  `(node["natural"="tree"];way["natural"="tree_row"];
way["barrier"~"^(wall|hedge|city_wall|retaining_wall)$"];
way["landuse"="forest"];relation["landuse"="forest"];
way["natural"~"^(wood|scrub)$"];relation["natural"="wood"];);`,
  `(nwr["shop"]["name"];nwr["amenity"]["name"];nwr["tourism"~"^(hotel|museum)$"]["name"];
nwr["office"="government"]["name"];nwr["leisure"~"^(stadium|sports_centre)$"]["name"];
node["highway"="bus_stop"]["name"];nwr["railway"="station"]["name"];);`,
];
const servers = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

type Response = {
  osm3s?: { timestamp_osm_base: string };
  elements: Element[];
  remark?: string;
};

async function load(query: string): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt++)
    for (const url of servers) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "User-Agent": "osm-surroundings-import/1.0" },
          body: new URLSearchParams({
            data: `[out:json][timeout:170][bbox:${area}];${query}out body geom;`,
          }),
        });
        const result = JSON.parse(await response.text());
        if (result.remark || !result.elements?.length)
          throw Error(result.remark ?? "empty response");
        return result;
      } catch (e) {
        console.error(
          new URL(url).host,
          (e as Error).message.slice(0, 120).replace(/\s+/g, " "),
        );
        await new Promise((done) => setTimeout(done, 15000));
      }
    }
  throw Error("No Overpass server answered");
}

const files = process.argv.slice(2);
const responses: Response[] = [];
if (files.length)
  for (const f of files) responses.push(JSON.parse(await readFile(f, "utf8")));
else for (const q of queries) responses.push(await load(q));

const timestamp = responses.map((r) => r.osm3s?.timestamp_osm_base ?? "").sort().at(-1)!;
const { surroundings: south } = JSON.parse(await readFile("public/south.json", "utf8")) as South;
const source = joinSurroundings(readSurroundings(responses.flatMap((r) => r.elements), timestamp), south);
const text = JSON.stringify(source);
await writeFile("public/surroundings.json", text);
console.log({
  timestamp: source.timestamp,
  megabytes: (text.length / 1e6).toFixed(1),
  ...Object.fromEntries(Object.entries(source).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length])),
});
