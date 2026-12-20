import { MAPILLARY_GRAPH_URL } from "./mapillary.ts";
import type { Db } from "./db.ts";
import { download } from "./downloads.ts";

export async function fetchPhotos(sql: Db, ids: string[], token: string) {
  if (!ids.length) return 0;
  if (!token) throw Error("MAPILLARY_TOKEN missing");
  const url =
    MAPILLARY_GRAPH_URL + "/?ids=" + ids.join(",") + "&fields=thumb_2048_url";
  const data = await download(url, {
    headers: { Authorization: "OAuth " + token },
  });
  const batch = JSON.parse(data.toString());
  let done = 0;
  for (const id of ids) {
    const src = batch[id]?.thumb_2048_url;
    if (!src) continue;
    if (new URL(src).protocol !== "https:") throw Error("Invalid photo URL");
    const image = await download(src);
    if (
      image[0] !== 255 ||
      image[1] !== 216 ||
      image.at(-2) !== 255 ||
      image.at(-1) !== 217
    )
      throw Error("Invalid JPEG");
    await sql`insert into photos(image_id,jpeg) values(${id},${image}) on conflict do nothing`;
    done++;
  }
  return done;
}
