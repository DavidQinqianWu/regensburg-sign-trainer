import { connect } from "#storage/db.ts";
import { download } from "#storage/downloads.ts";
import { MAPILLARY_GRAPH_URL } from "#storage/mapillary.ts";

const sql = connect();
try {
  const token = process.env.MAPILLARY_TOKEN;
  if (!token) throw Error("Missing token");
  const rows =
    await sql`select id from mapillary_signs where lat between 49.021 and 49.036 and lng between 12.115 and 12.148 and not properties ? 'aligned_direction' order by id`;
  let stored = 0;
  for (let i = 0; i < rows.length; i += 40) {
    const ids = rows.slice(i, i + 40).map((r) => r.id);
    const result = await download(
      MAPILLARY_GRAPH_URL +
        "/?ids=" +
        ids.join(",") +
        "&fields=aligned_direction",
      { headers: { Authorization: "OAuth " + token } },
    );
    const batch = JSON.parse(result.toString());
    for (const id of ids) {
      const value = batch[id]?.aligned_direction;
      if (!Number.isFinite(value)) continue;
      await sql`update mapillary_signs set properties=properties||jsonb_build_object('aligned_direction',${value}::float8) where id=${id}`;
      stored++;
    }
  }
  console.log({ requested: rows.length, stored });
} finally {
  await sql.end();
}
