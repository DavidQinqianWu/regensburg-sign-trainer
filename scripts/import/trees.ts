import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { PNG } from "pngjs";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import type { Point } from "#core/data/roads.ts";
import { findCrowns } from "#core/regensburg/canopy.ts";
import type { GroundIndex } from "#core/regensburg/groundPhoto.ts";
import type { Lod2Source } from "#core/regensburg/lod2.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { unpackLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { packTrees, type MeasuredTree, type TreesSource } from "#core/regensburg/trees.ts";
import { palette } from "./palette.ts";
import { cell, cells, describe, photoShelf, readCanopy, readColours, rim, squaresOf, stencil, toField, type Seen } from "./readTrees.ts";

// Trees and bushes along the drive to Bad Abbach, measured from the surface
// model minus the terrain model: `npm run data:trees -- <folder>`. Squares
// missing in the folder are downloaded, some 45 MB each.
//   --check -28_24,-30_20   only draws what is found over the photo
const { values, positionals } = parseArgs({
  allowPositionals: true,
  // Numbers of tiles start with a minus sign.
  args: process.argv.slice(2).map((a) => (/^-\d/.test(a) ? " " + a : a)),
  options: { ground: { type: "string", default: "public/ground" }, out: { type: "string", default: "public/trees.json" }, check: { type: "string" }, offline: { type: "boolean", default: false } },
});
const folder = positionals[0];
if (!folder) throw Error("Usage: npm run data:trees -- <folder for the survey squares> [--check <i>_<j>,...] [--offline]");
const server = "https://download1.bayernwolke.de/a/";
const urls = { dom: (name: string) => `${server}dom20/DOM/32${name}_20_DOM.tif`, dgm: (name: string) => `${server}dgm/dgm1/${name}.tif` };

await mkdir(folder, { recursive: true });
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const index = (await read(join(values.ground, "index.json"))) as GroundIndex;
const tiles = values.check ? values.check.trim().split(",").map((t) => t.split("_").map(Number) as [number, number]) : index.tiles;

let newest = 0;
for (const name of isMainThread ? new Set(tiles.flatMap(([i, j]) => squaresOf(i, j))) : [])
  for (const kind of ["dom", "dgm"] as const) {
    const path = join(folder, `${kind}_${name}.tif`);
    let info = await stat(path).catch(() => undefined);
    if (!info) {
      if (values.offline) throw Error(path + " is missing");
      const response = await fetch(urls[kind](name));
      if (!response.ok || !response.body) throw Error(`${kind} ${name}: the server answered ${response.status}`);
      // A broken download must not look like a finished one.
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(path + ".part"));
      await rename(path + ".part", path);
      info = await stat(path);
      console.log(path, (info.size / 1e6).toFixed(0) + " MB");
    }
    newest = Math.max(newest, info.mtimeMs);
  }

type Found = { i: number; j: number; seen: Seen[] };
const found: Found[] = [];
if (isMainThread) {
  // Each tile is on its own, so all cores can help.
  const queue = tiles.map((_, k) => k);
  const crew = Array.from({ length: Math.min(tiles.length, 8, availableParallelism()) }, () => {
    const worker = new Worker(new URL(import.meta.url), { argv: process.argv.slice(2), workerData: tiles });
    return new Promise<void>((done, fail) => {
      const next = () => worker.postMessage(queue.shift() ?? -1);
      worker.on("message", (tile: Found) => {
        found.push(tile);
        if (found.length % 20 === 0) console.log(`${found.length} of ${tiles.length}`);
        next();
      });
      worker.on("error", fail);
      worker.on("exit", (code) => (code ? fail(Error("A worker stopped with code " + code)) : done()));
      next();
    });
  });
  await Promise.all(crew);
  found.sort((a, b) => a.i - b.i || a.j - b.j);
} else {
  const measure = await surveyor();
  parentPort!.on("message", async (k: number) => {
    if (k < 0) return parentPort!.close();
    const [i, j] = (workerData as [number, number][])[k]!;
    parentPort!.postMessage({ i, j, seen: await measure(i, j) });
  });
}

async function surveyor() {
  const { buildings } = (await read("public/surroundings.json")) as SurroundingsSource;
  const { buildings: measured } = (await read("public/lod2.json")) as Lod2Source;
  const { roads } = (await read("public/regensburg.json")) as { roads: (Parameters<typeof roadWidth>[0] & { bridge?: unknown })[] };
  const outlines = [...buildings, ...measured].map((b) => unpackLine(b[5]));
  const bridges = roads.filter((r) => r.bridge);
  const touches = (p: Point[], i: number, j: number) => {
    const [xs, zs] = [p.map((q) => q[0] / tileSize - i), p.map((q) => q[1] / tileSize - j)];
    return Math.max(...xs) > -0.1 && Math.min(...xs) < 1.1 && Math.max(...zs) > -0.1 && Math.min(...zs) < 1.1;
  };
  // The rim belongs to the neighbours.
  const own = (c: Seen) => c.x >= rim && c.z >= rim && c.x < rim + tileSize && c.z < rim + tileSize;
  // The surface model guesses in deep shade, where it often finds low bushes.
  const shaded = (c: Seen) => c.bush && c.colour[0] + c.colour[1] + c.colour[2] < 200;
  const photo = photoShelf(values.ground);
  return async (i: number, j: number) => {
    const [height, colours] = await Promise.all([readCanopy(folder!, i, j), readColours(photo, i, j)]);
    const drawn = stencil(i, j);
    for (const ring of outlines) if (touches(ring, i, j)) drawn.ring(ring);
    // With pavements and railings, whose shade looks like leaves.
    for (const road of bridges) if (touches(road.points, i, j)) drawn.line(road.points, roadWidth(road) / 2 + 6.5);
    const { crowns, regions } = findCrowns(toField(height, colours, drawn.mask));
    const seen = describe(crowns, regions, height, colours).filter((c) => own(c) && !shaded(c));
    if (values.check) await draw(i, j, seen, colours, height);
    return seen;
  };
}

if (isMainThread && !values.check) {
  const all = found.flatMap((t) => t.seen);
  const { colours, nearest } = palette(all.map((t) => t.colour), 40);
  const source: TreesSource = {
    source: index.source,
    licence: "CC BY 4.0",
    timestamp: new Date(newest).toISOString().slice(0, 10),
    colours,
    tiles: found.map(({ i, j, seen }) => [
      i,
      j,
      packTrees(
        i,
        j,
        seen.map((t): MeasuredTree => ({ x: i * tileSize - rim + t.x, z: j * tileSize - rim + t.z, height: t.height, radius: t.radius, kind: t.bush ? "bush" : t.conifer ? "conifer" : "leafy", deep: t.deep, colour: nearest(t.colour) })),
      ),
    ]),
  };
  const text = JSON.stringify(source);
  await writeFile(values.out, text);
  const count = (test: (t: Seen) => boolean) => all.filter(test).length;
  console.log({ out: values.out, megabytes: (text.length / 1e6).toFixed(2), trees: count((t) => !t.bush), conifers: count((t) => t.conifer), bushes: count((t) => t.bush), deep: count((t) => t.deep) });
}

// Yellow rings are leafy trees, cyan ones conifers, white ones bushes. The
// lower picture shows the measured height.
async function draw(i: number, j: number, seen: Seen[], colours: Uint8Array, height: Float32Array) {
  const png = new PNG({ width: cells * 2, height: cells });
  for (let k = 0; k < cells * cells; k++) {
    const [u, v] = [k % cells, Math.floor(k / cells)];
    png.data.set([colours[k * 3]!, colours[k * 3 + 1]!, colours[k * 3 + 2]!, 255], (v * cells * 2 + u) * 4);
    const h = Math.min(255, height[k]! * 12);
    png.data.set([h, h, height[k]! > 0.8 && height[k]! < 3 ? 120 : h, 255], (v * cells * 2 + u + cells) * 4);
  }
  for (const t of seen)
    for (let a = 0; a < 6.283; a += 0.5 / (t.radius / cell))
      for (const side of [0, cells]) {
        const [u, v] = [Math.floor((t.x + Math.cos(a) * t.radius) / cell), Math.floor((t.z + Math.sin(a) * t.radius) / cell)];
        if (u >= 0 && v >= 0 && u < cells && v < cells) png.data.set(t.bush ? [255, 255, 255] : t.conifer ? [0, 255, 255] : [255, 230, 0], (v * cells * 2 + u + side) * 4);
      }
  await mkdir("reports/trees", { recursive: true });
  const path = `reports/trees/check_${i}_${j}.png`;
  await writeFile(path, PNG.sync.write(png));
  const kinds = [seen.filter((t) => !t.bush && !t.conifer), seen.filter((t) => t.conifer), seen.filter((t) => t.bush)].map((l) => l.length);
  console.log(path, { leafy: kinds[0], conifers: kinds[1], bushes: kinds[2] });
}
