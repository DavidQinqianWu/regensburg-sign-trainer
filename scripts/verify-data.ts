import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect } from "./db.ts";
import { mapPoint, type MapData } from "../src/roads.ts";
import { type Traffic } from "../src/traffic.ts";
const sql = connect();
try {
  for (const name of ["city.json", "traffic.json", "questions.json", "snapshot.json"]) {
    const [row] =
      await sql`select content from downloads where key=${"local/" + name}`;
    assert.ok(
      row?.content.equals(await readFile("public/" + name)),
      name + " differs from database",
    );
  }
  const city: MapData = JSON.parse(await readFile("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    await readFile("public/traffic.json", "utf8"),
  );
  const rows =
    await sql`select id,tags,feature->'nodes' nodes,feature->'geometry' points from osm_features where kind='way'`;
  const ways = new Map(rows.map((r) => [Number(r.id), r]));
  let vertices = 0;
  for (const way of city.roads) {
    const original = ways.get(way.id)!;
    assert.equal(way.name, original.tags.name ?? original.tags.ref ?? "");
    const reversed = original.tags.oneway === "-1";
    assert.deepEqual(
      way.nodeIds,
      reversed ? [...original.nodes].reverse() : original.nodes,
    );
    assert.equal(way.points.length, original.points.length);
    way.points.forEach(([x, z], i) => {
      const p = original.points[reversed ? way.points.length - i - 1 : i];
      const [a, b] = mapPoint({ lat: p.lat, lng: p.lon });
      assert.ok(Math.hypot(x - a, z - b) < 0.008);
      vertices++;
    });
  }
  const signs = new Map(traffic.signs.map((s) => [s.id, s]));
  const raw = await sql`select id,lat,lng,value from mapillary_signs`;
  for (const row of raw) {
    const q = signs.get(row.id)!;
    assert.equal(q.lat, row.lat);
    assert.equal(q.lng, row.lng);
    assert.equal(q.value, row.value);
  }

  const controls =
    await sql`select node_id,way_id from osm_road_controls where control->>'highway' in ('traffic_signals','stop','give_way')`;
  const roads = new Map(city.roads.map((r) => [r.id, r]));
  let checked = 0;
  for (const ref of controls) {
    const road = roads.get(Number(ref.way_id));
    if (!road) continue;
    assert.ok(
      road.controls?.some(
        (c) =>
          c.node === Number(ref.node_id) && road.nodeIds![c.index] === c.node,
      ),
    );
    checked++;
  }
  console.log({
    matchedWays: city.roads.length,
    vertices,
    matchedSigns: raw.length,
    controlLinks: checked,
  });
} finally {
  await sql.end();
}
