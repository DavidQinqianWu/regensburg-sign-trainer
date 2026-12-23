import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { PNG } from "pngjs";
import type { Point } from "#core/data/roads.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import { move } from "#core/algorithms/roads/geometry.ts";
import { contains, coverIn, findTrees, pixelsIn, roofColour, tilePicture, type AerialPicture, type Rgb } from "#core/regensburg/aerialPhoto.ts";
import { photoBounds, photoMargin, type GroundIndex } from "#core/regensburg/groundPhoto.ts";
import { withModels, type Lod2Source } from "#core/regensburg/lod2.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { unpackLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { openWms, picture } from "./wms.ts";

// Reads the aerial photo for other steps. Loads lossless pictures once into
// reports/aerial, which is not part of the repository.
//   npm run data:aerial -- area "x,z x,z x,z"   roof colour, ground and trees inside
//   npm run data:aerial -- check -28,20         photo with the mapped road edges on top
//   npm run data:aerial -- roofs                writes the roof colours into public/lod2.json
//   npm run data:aerial -- trees                every tree on the tiles of public/ground
const { values, positionals } = parseArgs({
  allowPositionals: true,
  // Map coordinates start with a minus sign.
  args: process.argv.slice(2).map((a) => (/^-\d/.test(a) ? " " + a : a)),
  options: {
    server: { type: "string", default: "https://geoservices.bayern.de/od/wms/dop/v1/dop20" },
    ground: { type: "string", default: "public/ground" },
    out: { type: "string", default: "reports/aerial" },
    pause: { type: "string", default: "250" },
  },
});
const [task, ...rest] = positionals;
const { server, out } = values;
await mkdir(join(out, "png"), { recursive: true });
const read = async (path: string) => JSON.parse(await readFile(path, "utf8"));

let wms: ReturnType<typeof openWms> | undefined;
const pixels = (tileSize + 2 * photoMargin) * 4;
async function open(i: number, j: number): Promise<AerialPicture> {
  const path = join(out, "png", `${i}_${j}.png`);
  let bytes = await readFile(path).catch(() => undefined);
  if (!bytes) {
    wms ??= openWms(server);
    bytes = Buffer.from(await picture(await wms, photoBounds(i, j), pixels, "image/png"));
    await writeFile(path, bytes);
    await new Promise((done) => setTimeout(done, Number(values.pause)));
  }
  return tilePicture(i, j, PNG.sync.read(bytes));
}
const tileOf = (p: Point) => p.map((n) => Math.floor(n / tileSize)) as [number, number];
const points = (text: string) => text.trim().split(/\s+/).map((p) => p.split(",").map(Number) as Point);
const round = (n: number) => Math.round(n * 10) / 10;

// The middle of an outline decides on the picture. Its margin covers the
// overhang of ordinary houses, larger ones are read from this tile only.
const middle = (o: Point[]): Point => [0, 1].map((k) => (Math.min(...o.map((p) => p[k]!)) + Math.max(...o.map((p) => p[k]!))) / 2) as Point;
const roof = (photo: AerialPicture, outline: Point[]) => {
  const inner = pixelsIn(photo, outline, 0.8);
  return roofColour(inner.length >= 40 ? inner : (pixelsIn(photo, outline) as Rgb[]));
};

if (task === "area") {
  const outline = points(rest.join(" "));
  if (outline.length < 3 || outline.flat().some(Number.isNaN)) throw Error("Expected at least three points x,z");
  const photo = await open(...tileOf(middle(outline)));
  const trees = findTrees(photo).filter(([x, z]) => contains(outline, [x, z]));
  console.log(JSON.stringify({ roof: roof(photo, outline), cover: coverIn(photo, outline), trees: trees.map((t) => t.map(round)) }, null, 1));
} else if (task === "check") {
  // Magenta marks where the trainer draws the edges of a carriageway.
  const { roads } = (await read("public/regensburg.json")) as { roads: Parameters<typeof roadWidth>[0][] };
  for (const [i, j] of points(rest.join(" "))) {
    const photo = await open(i, j);
    const png = new PNG({ width: photo.width, height: photo.height });
    png.data.set(photo.data as Uint8Array);
    for (const road of roads)
      for (let k = 1; k < road.points.length; k++) {
        const [a, b] = [road.points[k - 1]!, road.points[k]!];
        const [length, yaw] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.atan2(b[0] - a[0], a[1] - b[1])];
        for (let at = 0; at <= length; at += 0.1)
          for (const side of [-1, 1]) {
            const p = move(a, yaw, at, (side * roadWidth(road)) / 2);
            const [u, v] = [0, 1].map((c) => Math.floor((p[c]! - photo.corner[c]!) / photo.metres)) as [number, number];
            if (u >= 0 && v >= 0 && u < photo.width && v < photo.height) png.data.set([255, 0, 255, 255], (v * photo.width + u) * 4);
          }
      }
    const path = join(out, `check_${i}_${j}.png`);
    await writeFile(path, PNG.sync.write(png));
    console.log(path);
  }
} else if (task === "roofs" || task === "trees") {
  const index = (await read(join(values.ground, "index.json"))) as GroundIndex;
  const measured = (await read("public/lod2.json")) as Lod2Source;
  const { buildings } = task === "roofs" ? measured : withModels((await read("public/surroundings.json")) as SurroundingsSource, measured);
  const outlines = buildings.map((b) => unpackLine(b[5]));
  const middles = outlines.map(middle);
  const results: unknown[] = [];
  for (const [i, j] of index.tiles) {
    const photo = await open(i, j);
    if (task === "trees") {
      // The margin belongs to the neighbour.
      const own = findTrees(photo).filter(([x, z]) => tileOf([x, z]).join() === [i, j].join());
      const near = outlines.filter((o) => Math.hypot(o[0]![0] - (i + 0.5) * tileSize, o[0]![1] - (j + 0.5) * tileSize) < tileSize);
      results.push(...own.filter(([x, z]) => !near.some((o) => contains(o, [x, z]))).map((t) => t.map(round)));
      continue;
    }
    for (const [building, outline] of outlines.entries()) {
      const at = middles[building]!;
      if (tileOf(at).join() !== [i, j].join()) continue;
      const found = roof(photo, outline);
      if (!found) continue;
      results.push({ building, at: at.map(round), ...found, share: round(found.share) });
      buildings[building]![6]![0] = found.colour;
    }
  }
  if (task === "roofs") await writeFile("public/lod2.json", JSON.stringify(measured));
  const path = join(out, task + ".json");
  await writeFile(path, "[\n" + results.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n");
  console.log({ [task]: results.length, path });
} else throw Error("Expected area, check, roofs or trees");
