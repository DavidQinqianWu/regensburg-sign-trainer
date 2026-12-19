import { connect, initialize, cached, download, requests } from "./db.ts";
const sql = connect();
try {
  await initialize(sql);
  for (let y = 2811; y <= 2814; y++)
    for (let x = 4369; x <= 4373; x++) {
      const key =
        y === 2812 && [4371, 4372].includes(x)
          ? "terrain/" + x
          : "terrain/" + x + "/" + y;
      await cached(sql, key, async () => {
        const png = await download(
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/" +
            x +
            "/" +
            y +
            ".png",
        );
        if (png.toString("ascii", 1, 4) !== "PNG")
          throw Error("Invalid elevation data");
        return png;
      });
    }
} finally {
  console.log(requests);
  await sql.end();
}
