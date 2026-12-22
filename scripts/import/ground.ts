import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { photoBounds, photoMargin, tilesAlong, type GroundIndex } from "#core/regensburg/groundPhoto.ts";
import { groundRoute } from "./groundRoute.ts";
import { jpegSize, openWms, picture } from "./wms.ts";

// Aerial photos of the ground along the drive to Bad Abbach, one JPEG per map
// tile: `npm run data:ground`. Files that exist are kept, so an interrupted
// run continues where it stopped.
const { values } = parseArgs({
  options: {
    server: { type: "string", default: "https://geoservices.bayern.de/od/wms/dop/v1/dop20" },
    out: { type: "string", default: "public/ground" },
    reach: { type: "string", default: "130" }, // Metres on both sides of the route.
    limit: { type: "string", default: "25" }, // Megabytes for all pictures.
    pixels: { type: "string" },
    pause: { type: "string", default: "250" }, // Milliseconds after each request.
  },
});
const { server, out } = values;
const limit = Number(values.limit) * 1e6;
const pause = Number(values.pause);
const metres = tileSize + 2 * photoMargin;
const tiles = tilesAlong(groundRoute, Number(values.reach));
const wms = await openWms(server, pause * 8);
console.log({ tiles: tiles.length, layer: wms.layer, version: wms.version, crs: wms.crs });
await mkdir(out, { recursive: true });

const file = (i: number, j: number) => join(out, `${i}_${j}.jpg`);
const load = (i: number, j: number, pixels: number) => picture(wms, photoBounds(i, j), pixels, "image/jpeg", pause * 8);
const rest = () => new Promise((done) => setTimeout(done, pause));
async function save(i: number, j: number, bytes: Buffer) {
  await writeFile(file(i, j) + ".part", bytes);
  await rename(file(i, j) + ".part", file(i, j));
}

// 25 cm a pixel if it fits. A few tiles spread over the route tell how large
// the whole set becomes, because the server decides on the compression.
const sharpness = [metres * 4, metres * 3.5, metres * 3, metres * 2.5];
let pixels = Number(values.pixels ?? 0);
const old = await readFile(join(out, "index.json"), "utf8").then((t) => JSON.parse(t) as GroundIndex, () => undefined);
if (!pixels && old?.tiles.length) pixels = old.pixels;
for (const size of pixels ? [] : sharpness) {
  let sum = 0;
  const samples = [0.05, 0.25, 0.45, 0.65, 0.8, 0.95].map((t) => tiles[Math.floor(t * tiles.length)]!);
  for (const [i, j] of samples) {
    const bytes = await load(i, j, size);
    sum += bytes.length;
    await save(i, j, bytes);
    await rest();
  }
  pixels = size;
  const expected = (sum / samples.length) * tiles.length;
  console.log(`${((metres / size) * 100).toFixed(0)} cm a pixel: about ${(expected / 1e6).toFixed(1)} MB`);
  if (expected < limit * 0.95) break;
}

const done: [number, number][] = [],
  failed: string[] = [];
let total = 0;
const queue = [...tiles];
await Promise.all(
  [1, 2].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [i, j] = next;
      try {
        const kept = await readFile(file(i, j)).catch(() => undefined);
        const fits = kept && jpegSize(kept)?.[0] === pixels;
        const bytes = fits ? kept : await load(i, j, pixels);
        if (!fits) {
          await save(i, j, bytes);
          await rest();
        }
        total += bytes.length;
        done.push(next);
        if (done.length % 20 === 0) console.log(`${done.length} of ${tiles.length}`);
      } catch (e) {
        failed.push(`${i}_${j}: ${(e as Error).message}`);
        // A server that refuses everything should not be asked 200 times.
        if (failed.length > 8) queue.length = 0;
      }
    }
  }),
);
const index: GroundIndex = {
  source: "Bayerische Vermessungsverwaltung, www.geodaten.bayern.de",
  licence: "CC BY 4.0",
  fetched: new Date().toISOString().slice(0, 10),
  margin: photoMargin,
  pixels,
  tiles: done.sort((a, b) => a[0] - b[0] || a[1] - b[1]),
};
await writeFile(join(out, "index.json"), JSON.stringify(index) + "\n");
console.log({ pictures: done.length, pixels, megabytes: (total / 1e6).toFixed(1), folder: out });
if (total > limit) console.error(`More than ${values.limit} MB. Run again with --pixels ${Math.round(pixels * 0.85)}`);
if (failed.length) {
  console.error(failed.join("\n") + "\nRun the command again to load the missing pictures.");
  process.exitCode = 1;
}
