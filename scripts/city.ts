import { PNG } from "pngjs";
import { writeFile } from "node:fs/promises";
import { connect, initialize } from "./db.ts";
import { mapPoint, type Point, type Road, type MapData } from "../src/roads.ts";

const sql = connect();
type NodeTags = Record<string, string>;
try {
  await initialize(sql);
  const controls = new Map<number, NodeTags>();
  for (const r of await sql`select id,tags from osm_features where kind='node' and tags->>'highway' in ('traffic_signals','stop','give_way')`)
    controls.set(Number(r.id), r.tags);
  const ways =
    await sql`select id,tags,feature->'nodes' as nodes,feature->'geometry' as points from osm_features where kind='way' and tags ? 'highway' and tags->>'highway' not in ('path','footway','track') and coalesce(tags->>'area','no')!='yes' order by id`;
  const roads: Road[] = [];
  for (const w of ways) {
    const t = w.tags;
    const nodes: number[] = w.nodes;
    const points: Point[] = w.points.map((g: { lat: number; lon: number }) => {
      const [x, z] = mapPoint({ lat: g.lat, lng: g.lon });
      return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
    });
    if (points.length < 2 || points.some((p) => !p.every(Number.isFinite)))
      throw Error("Invalid OSM way " + w.id);
    const reverse = t.oneway === "-1";
    if (reverse) {
      nodes.reverse();
      points.reverse();
    }
    const roundabout = t.junction === "roundabout";
    const single =
      reverse ||
      ["yes", "true", "1"].includes(t.oneway) ||
      ((roundabout || t.highway === "motorway") && t.oneway !== "no");
    const lanes =
      parseInt(t.lanes) || (single || t.highway === "service" ? 1 : 2);
    const back = t["turn:lanes:backward"]?.split("|");
    const fwd = single
      ? lanes
      : parseInt(t["lanes:forward"]) ||
        Math.max(
          1,
          lanes - (parseInt(t["lanes:backward"]) || back?.length || 1),
        );
    const road: Road = {
      id: Number(w.id),
      kind: t.highway,
      name: t.name ?? t.ref ?? "",
      lanes,
      forward: Math.min(fwd, lanes),
      points,
      nodeIds: nodes,
      marked:
        t.lane_markings !== "no" &&
        (!["residential", "living_street", "service", "pedestrian"].includes(
          t.highway,
        ) ||
          Boolean(t.lanes && lanes > 2)),
      turn: (single ? t["turn:lanes"] : t["turn:lanes:forward"])?.split("|"),
      back,
    };
    if (roundabout) road.roundabout = true;
    if (t.layer) road.layer = Number(t.layer) || 0;
    if (t.tunnel && t.tunnel !== "no") road.tunnel = true;
    if (t.bridge && t.bridge !== "no") road.bridge = true;
    nodes.forEach((node, index) => {
      const tags = controls.get(node);
      if (!tags) return;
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
  const city: MapData = { roads, heights, origin: [773.87156, 343.1796] };
  const bytes = Buffer.from(JSON.stringify(city));
  await sql`insert into downloads(key,content) values('local/city.json',${bytes}) on conflict(key) do update set content=excluded.content,fetched_at=now() where downloads.content is distinct from excluded.content`;
  await writeFile("public/city.json", bytes);
  console.log({
    ways: roads.length,
    roundaboutWays: roads.filter((r) => r.roundabout).length,
    controlNodes: new Set(
      roads.flatMap((r) => r.controls?.map((c) => c.node) ?? []),
    ).size,
  });
} finally {
  await sql.end();
}
