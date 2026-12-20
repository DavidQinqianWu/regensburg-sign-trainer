import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect } from "#storage/db.ts";
import { snapshotFiles } from "#storage/snapshots.ts";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { MapData } from "#core/data/roads.ts";
import { type Traffic } from "#core/data/traffic.ts";

const sql = connect();
try {
  const cityBytes = await readFile("public/city.json");
  const trafficBytes = await readFile("public/traffic.json");
  const city: MapData = JSON.parse(cityBytes.toString());
  const traffic: Traffic = JSON.parse(trafficBytes.toString());
  const { version, files } = snapshotFiles(city, traffic);
  const current: Record<string, Buffer> = {
    "city.json": cityBytes,
    "traffic.json": trafficBytes,
    "snapshot.json": await readFile("public/snapshot.json"),
  };
  for (const [name, bytes] of Object.entries(files))
    assert.ok(
      current[name]?.equals(bytes),
      name + " differs from the computed snapshot",
    );
  const [pair] = await sql`select version from map_snapshots
    where version = ${version}
      and city = (select content from downloads where key = 'local/city.json')
      and traffic = (select content from downloads where key = 'local/traffic.json')`;
  assert.ok(pair, "Missing or inconsistent published snapshot " + version);
  for (const [name, bytes] of Object.entries({
    ...current,
    "questions.json": await readFile("public/questions.json"),
  })) {
    const [row] =
      await sql`select content from downloads where key=${"local/" + name}`;
    assert.ok(row?.content.equals(bytes), name + " differs from database");
  }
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
    version,
    matchedWays: city.roads.length,
    vertices,
    matchedSigns: raw.length,
    controlLinks: checked,
  });
} finally {
  await sql.end();
}
