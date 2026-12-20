import { allSigns } from "./sign-tiles.ts";
import { connect, initialize } from "#storage/db.ts";
import { requests } from "#storage/downloads.ts";

const sql = connect();
try {
  await initialize(sql);
  for (const kind of ["traffic_sign", "point"]) {
    const signs = await allSigns(sql, kind);
    const table = sql(
      kind === "point" ? "mapillary_points" : "mapillary_signs",
    );
    await sql`insert into ${table} as old(id,lat,lng,value,code,last_seen_at,properties)
    select s->>'id',(s->>'lat')::float8,(s->>'lng')::float8,s->>'value',s->>'code',
      to_timestamp(nullif((s->'properties'->>'last_seen_at')::float8,0)/1000),s->'properties'
    from jsonb_array_elements(${JSON.stringify(signs)}::text::jsonb) s
    on conflict(id) do update set properties=old.properties||excluded.properties,code=excluded.code,lat=excluded.lat,lng=excluded.lng,value=excluded.value,last_seen_at=excluded.last_seen_at
    where old.last_seen_at is distinct from excluded.last_seen_at or not (old.properties @> excluded.properties) or old.code is distinct from excluded.code or old.lat<>excluded.lat or old.lng<>excluded.lng`;
  }
} finally {
  console.log(requests);
  await sql.end();
}
