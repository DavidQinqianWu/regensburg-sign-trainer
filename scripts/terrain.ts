import { terrainTiles } from "./cache-inputs.ts";
import { connect, initialize, cached, download, requests } from "./db.ts";
const sql = connect();
try {
  await initialize(sql);
  for (const { key, url } of terrainTiles) {
    await cached(sql, key, async () => {
      const png = await download(url);
      if (png.toString("ascii", 1, 4) !== "PNG")
        throw Error("Invalid elevation data");
      return png;
    });
  }
} finally {
  console.log(requests);
  await sql.end();
}
