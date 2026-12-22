import { readFile, writeFile } from "node:fs/promises";
import { AREA } from "#core/config.ts";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point, Tags } from "#core/data/roads.ts";
import {
  buildingKind,
  buildingLook,
  landmarkKind,
  packLine,
  type SurroundingsSource,
} from "#core/regensburg/surroundings.ts";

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

type LatLon = { lat: number; lon: number };
type Element = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  tags?: Tags;
  geometry?: LatLon[];
  members?: { role: string; geometry?: LatLon[] }[];
};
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

const point = (g: LatLon): Point => mapPoint({ lat: g.lat, lng: g.lon });
const files = process.argv.slice(2);
const responses: Response[] = [];
if (files.length)
  for (const f of files) responses.push(JSON.parse(await readFile(f, "utf8")));
else for (const q of queries) responses.push(await load(q));

// Join the open ways of a multipolygon into closed outlines.
function rings(parts: Point[][]) {
  const open = parts.map((p) => [...p]);
  const closed: Point[][] = [];
  const same = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  while (open.length) {
    const ring = open.pop()!;
    while (!same(ring[0]!, ring.at(-1)!)) {
      const i = open.findIndex((p) => same(p[0]!, ring.at(-1)!) || same(p.at(-1)!, ring.at(-1)!));
      if (i < 0) break;
      const [next] = open.splice(i, 1);
      if (!same(next![0]!, ring.at(-1)!)) next!.reverse();
      ring.push(...next!.slice(1));
    }
    if (ring.length > 3 && same(ring[0]!, ring.at(-1)!)) closed.push(ring);
  }
  return closed;
}
const outlines = (e: Element) =>
  e.geometry
    ? rings([e.geometry.map(point)])
    : rings((e.members ?? []).filter((m) => m.role !== "inner" && m.geometry).map((m) => m.geometry!.map(point)));

const source: SurroundingsSource = {
  timestamp: responses.map((r) => r.osm3s?.timestamp_osm_base ?? "").sort().at(-1)!,
  buildings: [],
  trees: [],
  rows: [],
  woods: [],
  walls: [],
  landmarks: [],
};
const seen = new Set<string>();
for (const e of responses.flatMap((r) => r.elements).sort((a, b) => a.id - b.id)) {
  const { tags = {} } = e;
  const name = e.type + e.id;
  if (seen.has(name)) continue;
  seen.add(name);
  const kind = buildingKind(tags);
  if (kind) for (const ring of outlines(e)) source.buildings.push([kind, ...buildingLook(tags), packLine(ring.slice(0, -1))]);
  if (tags.natural === "tree" && e.lat !== undefined) source.trees.push(point(e as LatLon).map((n) => Number(n.toFixed(1))) as Point);
  if (tags.natural === "tree_row" && e.geometry) source.rows.push(packLine(e.geometry.map(point)));
  if (tags.landuse === "forest" || tags.natural === "wood") for (const ring of outlines(e)) source.woods.push(packLine(ring));
  if (/^(wall|hedge|city_wall|retaining_wall)$/.test(tags.barrier ?? "") && e.geometry)
    source.walls.push([tags.barrier === "hedge" ? 1 : tags.barrier === "city_wall" ? 2 : 0, packLine(e.geometry.map(point))]);
  const mark = landmarkKind(tags);
  if (mark) {
    const all = e.lat !== undefined ? [point(e as LatLon)] : (outlines(e)[0] ?? []);
    if (!all.length) continue;
    const p = [0, 1].map((k) => Number((all.reduce((s, q) => s + q[k]!, 0) / all.length).toFixed(1))) as Point;
    source.landmarks.push([mark, tags.brand && tags.brand.length < tags.name!.length ? tags.brand : tags.name!, ...p]);
  }
}
const text = JSON.stringify(source);
await writeFile("public/surroundings.json", text);
console.log({
  timestamp: source.timestamp,
  megabytes: (text.length / 1e6).toFixed(1),
  ...Object.fromEntries(Object.entries(source).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])),
});
