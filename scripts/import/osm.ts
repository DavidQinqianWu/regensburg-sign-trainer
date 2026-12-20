import { readFile } from "node:fs/promises";
import {
  localFiles,
  legacyMap,
  overpassQueries,
  terrainTiles,
} from "#storage/cache-inputs.ts";
import { connect, initialize } from "#storage/db.ts";
import { cached, download, requests } from "#storage/downloads.ts";
import type { QuestionBank } from "#core/data/questions.ts";

const sql = connect();
async function osm({ name, key, query }: (typeof overpassQueries)[number]) {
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
  for (const name of localFiles) {
    const data = await readFile("public/" + name);
    await sql`insert into downloads(key,content) values(${"local/" + name},${data}) on conflict(key) do update set content=excluded.content,fetched_at=now() where downloads.content is distinct from excluded.content`;
    if (name === "questions.json") {
      const bank = JSON.parse(data.toString()) as QuestionBank;
      await sql`insert into quiz_questions(id,image_id,question)
       select q->>'id',q->>'imageId',q from jsonb_array_elements(${JSON.stringify(bank.questions)}::text::jsonb) q
       on conflict(id) do update set image_id=excluded.image_id,question=excluded.question where quiz_questions.question is distinct from excluded.question`;
    }
  }
  for (const { key, url } of [
    legacyMap,
    ...terrainTiles.filter((tile) => tile.legacy),
  ]) {
    await cached(sql, key, () => download(url));
  }
}
try {
  await initialize(sql);
  await local();
  for (const request of overpassQueries) {
    try {
      await osm(request);
    } catch (e) {
      console.error(request.name, (e as Error).message.slice(0, 160));
      process.exitCode = 1;
    }
  }
} finally {
  console.log(requests);
  await sql.end();
}
