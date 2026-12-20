import assert from "node:assert/strict";
import { mapPoint, distance } from "#core/algorithms/roads/geometry.ts";
import { connect } from "#storage/db.ts";

const sql = connect();
try {
  const origin = { lat: 49.028, lng: 12.13 };
  const sample = { lat: 49.02736, lng: 12.13889 };
  const [row] = await sql`select postgis_version() as postgis,
    ST_Distance(ST_SetSRID(ST_MakePoint(${origin.lng},${origin.lat}),4326)::geography,
    ST_SetSRID(ST_MakePoint(${sample.lng},${sample.lat}),4326)::geography) as metres`;
  const projected = distance(mapPoint(origin), mapPoint(sample));
  assert.ok(
    row && Math.abs(row.metres - projected) < 3,
    "Projection differs by over 3 m",
  );
  console.log({ postgis: row.postgis, metres: row.metres, projected });
  await sql.begin("read only", async (tx) => {
    // Empty databases would otherwise prefer a sequential scan.
    await tx`set local enable_seqscan = off`;
    for (const [table, index] of [
      ["mapillary_signs", "signs_geo"],
      ["mapillary_points", "points_geo"],
    ] as const) {
      const plan =
        await tx`explain (analyze,format json) select id from ${tx(table)}
        where ST_DWithin(ST_SetSRID(ST_MakePoint(lng,lat),4326)::geography,
        ST_SetSRID(ST_MakePoint(${sample.lng},${sample.lat}),4326)::geography,50)`;
      assert.ok(
        JSON.stringify(plan).includes(index),
        "Missing spatial plan for " + table,
      );
      console.log(index, "OK");
    }
  });
} finally {
  await sql.end();
}
