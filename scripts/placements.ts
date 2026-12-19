import { connect, initialize } from "./db.ts";
import { roadNetwork, distance, mapPoint } from "../src/roads.ts";
import { place, type Traffic, type Marker } from "../src/traffic.ts";
import { writeFile } from "node:fs/promises";
import { supportedFace } from "../src/roadSigns.ts";
const sql = connect();
try {
  await initialize(sql);
  const [snapshot] =
    await sql`select content from downloads where key='local/city.json'`;
  const net = roadNetwork(JSON.parse(snapshot!.content.toString()));
  const rows =
    await sql`select t.value,t.id,t.lat,t.lng,t.code,t.source,t.category,t.last_seen_at,
     (t.details->>'aligned_direction')::float8 as facing,(q.question->'camera'->>'heading')::float8 as camera
     from traffic_inventory t left join quiz_questions q on t.source='mapillary_sign' and t.id=q.id
     where source='mapillary_sign' or category='street_lamp' or (source='osm_node' and category='sign' and details->>'highway' is distinct from 'stop') order by source desc,t.id`;
  const result: Traffic = { signs: [], lamps: [], observations: [] };
  const observations =
    await sql`select id,lat,lng,category,value,source from traffic_inventory where category in ('signal_head','signal_node','mini_roundabout','sign_observation','lane_arrow') or (category='marking' and value='marking--discrete--stop-line') order by source,id`;
  for (const r of observations)
    result.observations.push({
      id: r.id,
      lat: r.lat,
      lng: r.lng,
      category: r.category,
      value: r.value,
      source: r.source,
    });
  for (const r of rows) {
    const point = {
      id: r.source === "osm_node" ? "osm-" + r.id : r.id,
      lat: r.lat,
      lng: r.lng,
    };
    if (r.category === "street_lamp") {
      if (net.nearest(mapPoint(point)).gap > 12) continue;
      if (result.lamps.some((l) => distance(mapPoint(l), mapPoint(point)) < 5))
        continue;
      result.lamps.push({ ...point, source: r.source });
      continue;
    }
    const name = String(r.value).replace(/--g\d+$/, "");
    const extra: Record<string, string> = {
      "information--parking": "314",
      "information--motorway": "330.1",
      "information--end-of-motorway": "330.2",
      "information--limited-access-road": "331.1",
      "information--tunnel": "327",
      "regulatory--no-pedestrians": "259",
      "regulatory--dual-path-pedestrians-and-bicycles": "241",
      "warning--road-narrows-left": "121-10",
      "regulatory--one-way-left": "220-10",
    };
    const osmCode = /^DE:([0-9.]+)$/.exec(name)?.[1];
    const code = extra[name] ?? osmCode ?? r.code;
    const heading = r.facing === null ? r.camera : (r.facing + 180) % 360;
    const match = place(net, point, heading);
    const direction: Marker["direction"] =
      r.facing !== null
        ? "feature"
        : r.camera !== null
          ? "camera"
          : match.heading === null
            ? "unknown"
            : "estimate";
    result.signs.push({
      ...point,
      value: r.value,
      code,
      observed: r.last_seen_at?.toISOString() ?? null,
      direction,
      ...match,
    });
  }
  const bytes = Buffer.from(JSON.stringify(result));
  await sql`insert into downloads(key,content) values('local/traffic.json',${bytes}) on conflict(key) do update set content=excluded.content,fetched_at=now() where downloads.content is distinct from excluded.content`;
  await writeFile("public/traffic.json", bytes);
  const display = result.signs.filter((s) => s.code && supportedFace(s.code));
  console.log({
    records: result.signs.length,
    display: display.length,
    estimated: display.filter((s) => s.direction === "estimate").length,
    limits: display.filter((s) => s.code?.startsWith("274")).length,
    lamps: result.lamps.length,
  });
} finally {
  await sql.end();
}
