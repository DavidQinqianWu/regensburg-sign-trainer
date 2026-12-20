import type { Connect } from "vite";
import type { Db } from "#storage/db.ts";
import { fetchPhotos } from "#storage/photo-store.ts";

export function localApi(sql: Db, token: string): Connect.NextHandleFunction {
  const pending = new Map<string, Promise<number>>();
  const unavailable = new Set<string>();
  let streets: Buffer | undefined;
  return async (req, res, next) => {
    const path = req.url?.split("?")[0];
    if (req.method !== "GET" || !path) return next();
    const photo = path.match(/^\/local\/photo\/(\d{1,20})$/);
    function send(data: Buffer, type = "application/json") {
      res.setHeader("Content-Type", type);
      res.setHeader("X-Data-Source", "postgres");
      res.end(data);
    }
    try {
      if (path === "/traffic.json" || path === "/city.json") {
        const version = new URLSearchParams(req.url?.split("?")[1]).get("v");
        if (version && /^[a-f0-9]{64}$/.test(version)) {
          // Both requests must read the same pair even across a publication.
          const field = sql(path === "/city.json" ? "city" : "traffic");
          const [row] = await sql`select ${field} as content from map_snapshots
            where version = ${version}`;
          if (row) return send(row.content);
          return next();
        }
      }
      if (path === "/snapshot.json") res.setHeader("Cache-Control", "no-store");
      if (
        path === "/snapshot.json" ||
        path === "/questions.json" ||
        path === "/roads.json" ||
        path === "/traffic.json" ||
        path === "/city.json"
      ) {
        const [row] =
          await sql`select content from downloads where key=${"local" + path}`;
        if (row) return send(row.content);
        return next();
      }
      if (path === "/local/streets") {
        if (!streets) {
          const [row] = await sql`select json_agg(line)::text as data from (
            select (select json_agg(json_build_array(p->'lat',p->'lon')) from jsonb_array_elements(feature->'geometry') p where p ? 'lat') as line
            from osm_features where kind='way' and tags ? 'highway'
          ) t where line is not null`;
          if (!row?.data) return next();
          streets = Buffer.from(row.data);
        }
        return send(streets);
      }
      if (!photo) return next();
      const id = photo[1]!;
      const read = async () =>
        (await sql`select jpeg from photos where image_id=${id}`)[0]?.jpeg;
      let image = await read();
      if (!image && token && !unavailable.has(id)) {
        const [known] =
          await sql`select 1 from quiz_questions where image_id=${id} limit 1`;
        if (known) {
          if (!pending.has(id))
            pending.set(
              id,
              fetchPhotos(sql, [id], token).finally(() => pending.delete(id)),
            );
          if (!(await pending.get(id))) unavailable.add(id);
          image = await read();
        }
      }
      if (!image) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.setHeader("Cache-Control", "private, max-age=86400");
      send(image, "image/jpeg");
    } catch {
      if (!path.startsWith("/local/")) return next();
      res.statusCode = 503;
      res.end();
    }
  };
}
