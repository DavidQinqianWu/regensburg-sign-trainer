import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { AREA } from "../src/config.ts";
import { connect, initialize, cached, download, requests } from "./db.ts";
import type { QuestionBank } from "../src/types.ts";

const sql = connect();
const area = [AREA.south, AREA.west, AREA.north, AREA.east].join(",");
const queries = {
  controls:
    'node["highway"~"^(traffic_signals|give_way|stop|crossing|mini_roundabout|speed_camera|traffic_mirror)$"];node["traffic_sign"];node["traffic_signals"];node["railway"="level_crossing"];node["traffic_calming"];',
  roads:
    'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$|^(residential|unclassified|living_street|service|road|pedestrian)$"];way["traffic_sign"];',
  lamps: 'node["highway"="street_lamp"];',
  restrictions: 'rel["type"="restriction"];',
};
async function osm(name: string, filter: string) {
  const query = `[out:json][timeout:90][bbox:${area}];(${filter});out body geom;`;
  const key =
    "overpass/" + name + "/" + createHash("sha256").update(query).digest("hex");
  const content = await cached(sql, key, async () => {
    const bytes = await download(
      "https://overpass-api.de/api/interpreter?data=" +
        encodeURIComponent(query),
      {
        headers: {
          "User-Agent": "RegensburgSignTrainer/1.0 (local educational project)",
        },
      },
    );
    const result = JSON.parse(bytes.toString());
    if (
      result.remark ||
      !Array.isArray(result.elements) ||
      !result.elements.length
    )
      throw Error("Incomplete Overpass response: " + result.remark);
    return bytes;
  });
  const result = JSON.parse(content.toString());
  await sql`insert into osm_features(kind,id,tags,feature)
    select e->>'type',(e->>'id')::bigint,coalesce(e->'tags','{}'::jsonb),e
    from jsonb_array_elements(${JSON.stringify(result.elements)}::text::jsonb) e
    on conflict(kind,id) do update set tags=excluded.tags,feature=excluded.feature
    where osm_features.feature is distinct from excluded.feature`;
  console.log(name, result.elements.length, result.osm3s.timestamp_osm_base);
}
async function local() {
  for (const name of ["questions.json", "roads.json"]) {
    const data = await readFile("public/" + name);
    await sql`insert into downloads(key,content) values(${"local/" + name},${data}) on conflict(key) do update set content=excluded.content,fetched_at=now() where downloads.content is distinct from excluded.content`;
    if (name === "questions.json") {
      const bank = JSON.parse(data.toString()) as QuestionBank;
      await sql`insert into quiz_questions(id,image_id,question)
       select q->>'id',q->>'imageId',q from jsonb_array_elements(${JSON.stringify(bank.questions)}::text::jsonb) q
       on conflict(id) do update set image_id=excluded.image_id,question=excluded.question where quiz_questions.question is distinct from excluded.question`;
    }
  }
  for (const [key, url] of [
    [
      "osm/map/12.115,49.021,12.148,49.036",
      "https://api.openstreetmap.org/api/0.6/map?bbox=12.115,49.021,12.148,49.036",
    ],
    ...[4371, 4372].map((x) => [
      "terrain/" + x,
      "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/" +
        x +
        "/2812.png",
    ]),
  ] as [string, string][]) {
    await cached(sql, key, () => download(url));
  }
}
try {
  await initialize(sql);
  await local();
  for (const [name, query] of Object.entries(queries)) {
    try {
      await osm(name, query);
    } catch (e) {
      console.error(name, (e as Error).message.slice(0, 160));
      process.exitCode = 1;
    }
  }
} finally {
  console.log(requests);
  await sql.end();
}
