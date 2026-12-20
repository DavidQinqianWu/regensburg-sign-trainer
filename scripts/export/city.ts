import { exportRouting } from "./routing.ts";
import {
  parseLanes,
  isZebra,
  pathType,
  metres,
} from "#core/algorithms/roads/lanes.ts";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point, Road, MapData } from "#core/data/roads.ts";
import { PNG } from "pngjs";
import type { TransactionSql } from "postgres";

type NodeTags = Record<string, string>;
export async function exportCity(sql: TransactionSql): Promise<MapData> {
  const controls = new Map<number, NodeTags>();
  for (const r of await sql`select id,tags from osm_features where kind='node' and tags->>'highway' in ('traffic_signals','stop','give_way','crossing')`)
    controls.set(Number(r.id), r.tags);
  const ways =
    await sql`select id,tags,feature->'nodes' as nodes,feature->'geometry' as points from osm_features where kind='way' and tags ? 'highway' and tags->>'highway' != 'track' and coalesce(tags->>'area','no')!='yes' order by id`;
  const roads: Road[] = [];
  const paths: NonNullable<MapData["paths"]> = [];
  for (const w of ways) {
    const t = w.tags;
    const nodes: number[] = w.nodes;
    const points: Point[] = w.points.map((g: { lat: number; lon: number }) => {
      const [x, z] = mapPoint({ lat: g.lat, lng: g.lon });
      return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
    });
    if (points.length < 2 || points.some((p) => !p.every(Number.isFinite)))
      throw Error("Invalid OSM way " + w.id);
    if (["path", "footway", "cycleway"].includes(t.highway)) {
      const kind = pathType(t);
      if (kind)
        paths.push({
          id: Number(w.id),
          kind,
          points,
          width: metres(t.width) ?? (kind === "shared" ? 2.5 : 1.8),
        });
      continue;
    }
    const reverse = t.oneway === "-1";
    if (reverse) {
      nodes.reverse();
      points.reverse();
    }
    const roundabout = t.junction === "roundabout";
    const road: Road = {
      id: Number(w.id),
      kind: t.highway,
      name: t.name ?? t.ref ?? "",
      ...parseLanes(t),
      points,
      nodeIds: nodes,
    };
    if (roundabout) road.roundabout = true;
    // Keep source directions as tagged. Consumers can detect normalized -1 ways.
    const rules = Object.fromEntries(
      Object.entries(t as NodeTags).filter(([key]) =>
        /^(oneway|priority_road(:forward|:backward)?|maxspeed(:forward|:backward)?(:conditional)?|maxspeed:type|zone:maxspeed|source:maxspeed|maxspeed:advisory|junction|access|service)$/.test(
          key,
        ),
      ),
    );
    if (Object.keys(rules).length) road.rules = rules;
    if (t.layer) road.layer = Number(t.layer) || 0;
    if (t.tunnel && t.tunnel !== "no") road.tunnel = true;
    if (t.bridge && t.bridge !== "no") road.bridge = true;
    nodes.forEach((node, index) => {
      const tags = controls.get(node);
      if (!tags) return;
      if (tags.highway === "crossing") {
        (road.crossings ??= []).push({ node, index, zebra: isZebra(tags) });
        return;
      }
      const dir = tags["traffic_signals:direction"] ?? tags.direction;
      (road.controls ??= []).push({
        index,
        node,
        stop: tags.highway === "stop",
        yield: tags.highway === "give_way",
        reverse: reverse ? dir === "forward" : dir === "backward",
      });
    });
    roads.push(road);
  }
  const heights = Array.from({ length: 1024 }, () => new Array<number>(1280));
  for (let y = 2811; y <= 2814; y++)
    for (let x = 4369; x <= 4373; x++) {
      const key =
        y === 2812 && [4371, 4372].includes(x)
          ? "terrain/" + x
          : "terrain/" + x + "/" + y;
      const [row] = await sql`select content from downloads where key=${key}`;
      if (!row) throw Error("Missing " + key);
      const { data } = PNG.sync.read(row.content);
      for (let i = 0; i < 65536; i++)
        heights[(y - 2811) * 256 + (i >> 8)]![(x - 4369) * 256 + (i % 256)] =
          Math.round(
            (data[i * 4]! * 256 +
              data[i * 4 + 1]! +
              data[i * 4 + 2]! / 256 -
              32768) *
              10,
          ) / 10;
    }
  const routing = await exportRouting(sql, roads);
  const city: MapData = {
    roads,
    paths,
    heights,
    origin: [773.87156, 343.1796],
    routing,
  };
  console.log({
    ways: roads.length,
    turnRestrictions: routing.restrictions.length,
    unresolved: routing.unsupported.length,
    roundaboutWays: roads.filter((r) => r.roundabout).length,
    controlNodes: new Set(
      roads.flatMap((r) => r.controls?.map((c) => c.node) ?? []),
    ).size,
  });
  return city;
}
