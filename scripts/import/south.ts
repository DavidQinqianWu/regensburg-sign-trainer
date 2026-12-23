import { readFile, writeFile } from "node:fs/promises";
import { PNG } from "pngjs";
import { SOUTH_AREA } from "#core/config.ts";
import { distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { linkSigns, placeSign } from "#core/algorithms/signs/signEvidence.ts";
import { osmSignStack } from "#core/data/signs.ts";
import type { MapData, Tags } from "#core/data/roads.ts";
import type { Observation, Traffic } from "#core/data/traffic.ts";
import { joinSouth, type South } from "#core/regensburg/south.ts";
import { routingData } from "../export/routing.ts";
import { readWays } from "../export/ways.ts";
import type { Element, LatLon } from "./osmElements.ts";
import { readRoadside } from "./readRoadside.ts";
import { joinSurroundings, readSurroundings } from "./readSurroundings.ts";

// Everything south of the city database, straight from the OpenStreetMap API
// and the public elevation tiles: `npm run data:south`. Needs no database.
const agent = { headers: { "User-Agent": "osm-map-import/1.0" } };
async function get(url: string) {
  const response = await fetch(url, agent);
  if (!response.ok) throw Error(`${response.status} ${new URL(url).host} ${(await response.text()).slice(0, 160)}`);
  return Buffer.from(await response.arrayBuffer());
}

type Raw = {
  type: "node" | "way" | "relation";
  id: number;
  timestamp: string;
  tags?: Tags;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
};
const nodes = new Map<number, Raw>(),
  ways = new Map<number, Raw>(),
  relations = new Map<number, Raw>();
const kinds = { node: nodes, way: ways, relation: relations };
// The API returns at most 50,000 nodes per request.
const [columns, rows] = [3, 4];
const { south: bottom, west, north, east } = SOUTH_AREA;
for (let j = 0; j < rows; j++)
  for (let i = 0; i < columns; i++) {
    const box = [west + ((east - west) * i) / columns, bottom + ((north - bottom) * j) / rows, west + ((east - west) * (i + 1)) / columns, bottom + ((north - bottom) * (j + 1)) / rows];
    const { elements } = JSON.parse((await get("https://api.openstreetmap.org/api/0.6/map.json?bbox=" + box.map((n) => n.toFixed(5)).join(","))).toString()) as { elements: Raw[] };
    for (const e of elements) kinds[e.type].set(e.id, e);
  }

const at = (id: number): LatLon => {
  const n = nodes.get(id)!;
  return { lat: n.lat!, lon: n.lon! };
};
const line = (w: Raw) => w.nodes!.map(at);
const byId = <A extends { id: number }>(list: Iterable<A>) => [...list].sort((a, b) => a.id - b.id);

const drivable = /^((motorway|trunk|primary|secondary|tertiary)(_link)?|residential|unclassified|living_street|service|road|pedestrian)$/;
const controls = new Map<number, Tags>();
for (const n of nodes.values()) if (/^(traffic_signals|stop|give_way|crossing)$/.test(n.tags?.highway ?? "")) controls.set(n.id, n.tags!);
const streets = byId(ways.values()).filter((w) => drivable.test(w.tags?.highway ?? "") && (w.tags!.area ?? "no") === "no");
const { roads } = readWays(
  streets.map((w) => ({ id: w.id, tags: w.tags!, nodes: [...w.nodes!], points: line(w) })),
  controls,
);
const routing = routingData(roads, [
  ...streets.map((w) => ({ id: w.id, kind: "way" as const, tags: w.tags! })),
  ...byId(relations.values())
    .filter((r) => r.tags?.type === "restriction")
    .map((r) => ({ id: r.id, kind: "relation" as const, tags: r.tags!, members: r.members! })),
]);

// The next rows of the elevation grid that city.json begins.
const heights = Array.from({ length: 512 }, () => new Array<number>(1280));
for (const y of [2815, 2816])
  for (let x = 4369; x <= 4373; x++) {
    const { data } = PNG.sync.read(await get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/${x}/${y}.png`));
    for (let i = 0; i < 65536; i++)
      heights[(y - 2815) * 256 + (i >> 8)]![(x - 4369) * 256 + (i % 256)] =
        Math.round((data[i * 4]! * 256 + data[i * 4 + 1]! + data[i * 4 + 2]! / 256 - 32768) * 10) / 10;
  }

const elements: Element[] = [
  ...[...nodes.values()].filter((n) => n.tags),
  ...[...ways.values()].map((w) => ({ ...w, geometry: line(w) })),
  ...[...relations.values()].map((r) => ({
    ...r,
    members: r.members!.map((m) => ({ role: m.role, ...(m.type === "way" && ways.has(m.ref) && { geometry: line(ways.get(m.ref)!) }) })),
  })),
];
const timestamp = [...kinds.node.values(), ...kinds.way.values()].reduce((last, e) => (e.timestamp > last ? e.timestamp : last), "");

const usedBy = new Map<number, { way: number; index: number }[]>();
for (const r of roads)
  r.nodeIds!.forEach((node, index) => {
    if (!usedBy.has(node)) usedBy.set(node, []);
    usedBy.get(node)!.push({ way: r.id, index });
  });
const observations: Observation[] = [];
for (const n of byId(nodes.values())) {
  const kind = n.tags?.highway ?? "";
  if (!/^(traffic_signals|stop|give_way|crossing|mini_roundabout)$/.test(kind) || !usedBy.has(n.id)) continue;
  const direction = n.tags!["traffic_signals:direction"] ?? n.tags!.direction;
  const o: Observation = {
    id: String(n.id),
    lat: n.lat!,
    lng: n.lon!,
    category: kind === "traffic_signals" ? "signal_node" : kind,
    value: n.tags!.traffic_sign ?? kind,
    source: "osm_node",
    ways: usedBy.get(n.id)!.map(({ way }) => ({
      way,
      ...(/^(forward|backward)$/.test(direction ?? "") && { reverse: (direction === "backward") !== (ways.get(way)!.tags!.oneway === "-1") }),
    })),
  };
  if (n.tags!.crossing) o.crossing = n.tags!.crossing;
  observations.push(o);
}

const read = async (name: string) => JSON.parse(await readFile("public/" + name, "utf8"));
const south: South = {
  timestamp,
  city: { roads, routing, heights },
  traffic: { signs: [], observations, lamps: [] },
  roadside: readRoadside(elements.filter((e) => e.type !== "relation" && e.tags?.highway), timestamp),
  surroundings: readSurroundings(elements, timestamp),
};
const joined: MapData = joinSouth(await read("city.json"), { signs: [], observations: [], lamps: [] }, { timestamp, paths: [], ways: {}, crossings: {} }, south).city;
const net = roadNetwork(joined);
const traffic: Traffic = south.traffic;
for (const n of byId(nodes.values())) {
  const { tags = {} } = n;
  const point = { id: "osm-" + n.id, lat: n.lat!, lng: n.lon! };
  if (tags.highway === "street_lamp") {
    if (net.nearest(mapPoint(point)).gap <= 12 && !traffic.lamps.some((l) => distance(mapPoint(l), mapPoint(point)) < 5)) traffic.lamps.push({ ...point, source: "osm_node" });
  } else if (tags.traffic_sign && !/^(traffic_signals|stop)$/.test(tags.highway ?? "")) {
    const value = tags.traffic_sign;
    const stack = osmSignStack(value, tags.maxspeed);
    const match = placeSign(net, { ...point, heading: null }, { direction: tags["traffic_sign:direction"] ?? tags.direction, reversedWays: joined.routing?.ways, laneSigns: tags["traffic_sign:lanes"], value });
    traffic.signs.push({
      ...point,
      value,
      code: stack[0] ?? null,
      observed: null,
      direction: match.match.mappedDirection ? "feature" : match.heading === null ? "unknown" : "estimate",
      ...match,
      ...(stack.length > 1 && { stack }),
    });
  }
}
linkSigns(traffic.signs, net.controls);

const text = JSON.stringify(south);
await writeFile("public/south.json", text);
const all = JSON.stringify(joinSurroundings(await read("surroundings.json"), south.surroundings));
await writeFile("public/surroundings.json", all);
console.log({
  timestamp,
  megabytes: (text.length / 1e6).toFixed(1),
  surroundings: (all.length / 1e6).toFixed(1),
  roads: roads.length,
  controls: observations.length,
  signs: traffic.signs.length,
  restrictions: routing.restrictions.length,
  paths: south.roadside.paths.length,
  buildings: south.surroundings.buildings.length,
});
