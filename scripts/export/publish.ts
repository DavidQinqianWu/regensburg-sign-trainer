import { connect, initialize } from "#storage/db.ts";
import {
  mapillaryTiles,
  overpassQueries,
  terrainTiles,
} from "#storage/cache-inputs.ts";
import { exportCity } from "./city.ts";
import { exportTraffic } from "./placements.ts";
import { publishStatic, snapshotFiles } from "#storage/snapshots.ts";

// Only the active query and tile set feeds this export. The cache may also
// contain older Overpass responses or tiles outside the current area.
const inputKeys = [
  ...overpassQueries,
  ...terrainTiles,
  ...mapillaryTiles("traffic_sign"),
  ...mapillaryTiles("point"),
  { key: "local/questions.json" },
].map(({ key }) => key);

const sql = connect();
try {
  await initialize(sql);
  await publishStatic("public", async (install) => {
    await sql.begin("isolation level repeatable read", async (tx) => {
      // Serialize publishers before reading inputs. Readers of older versions
      // remain available during the build.
      await tx`lock table map_snapshots in exclusive mode`;
      const city = await exportCity(tx);
      const traffic = await exportTraffic(tx, city);
      const { version, files } = snapshotFiles(city, traffic);
      await tx`insert into map_snapshots (version, city, traffic, inputs)
        select ${version}, ${files["city.json"]}, ${files["traffic.json"]},
          jsonb_agg(jsonb_build_object('key', key, 'fetchedAt', fetched_at,
            'sha256', encode(sha256(content), 'hex')) order by key)
        from downloads
        where key in ${tx(inputKeys)}
        on conflict (version) do nothing`;
      for (const [file, bytes] of Object.entries(files)) {
        await tx`insert into downloads (key, content) values (${"local/" + file}, ${bytes})
          on conflict (key) do update set content = excluded.content, fetched_at = now()
          where downloads.content is distinct from excluded.content`;
      }
      await install(files);
    });
  });
} finally {
  await sql.end();
}
