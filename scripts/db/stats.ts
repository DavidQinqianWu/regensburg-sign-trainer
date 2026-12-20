import { connect } from "#storage/db.ts";

const sql = connect();
try {
  console.table(
    await sql`
  select 'Mapillary signs' dataset,count(*) records from mapillary_signs
  union all select 'Mapillary points',count(*) from mapillary_points
  union all select 'OSM '||kind,count(*) from osm_features group by kind
  union all select 'Quiz questions',count(*) from quiz_questions
  union all select 'Quiz images needed',count(distinct image_id) from quiz_questions
  union all select 'Quiz images stored',count(*) from photos
  union all select 'Cached responses and files',count(*) from downloads`,
  );
  console.table(
    await sql`select tags->>'highway' as control,count(*) from osm_features where kind='node' and tags ? 'highway' group by 1 order by 2 desc`,
  );
  console.table(
    await sql`select pg_size_pretty(pg_database_size(current_database())) as database_size`,
  );
} finally {
  await sql.end();
}
