import { connect, initialize } from "#storage/db.ts";
import { fetchPhotos } from "#storage/photo-store.ts";

const sql = connect();
try {
  await initialize(sql);
  const rows =
    await sql`select distinct image_id from quiz_questions where not exists(select 1 from photos where photos.image_id=quiz_questions.image_id) order by image_id`;
  let done = 0;
  for (let i = 0; i < rows.length; i += 40) {
    done += await fetchPhotos(
      sql,
      rows.slice(i, i + 40).map((row) => row.image_id),
      process.env.MAPILLARY_TOKEN ?? "",
    );
  }
  console.log({
    requested: rows.length,
    stored: done,
    unavailable: rows.length - done,
  });
  if (done < rows.length) process.exitCode = 1;
} finally {
  await sql.end();
}
