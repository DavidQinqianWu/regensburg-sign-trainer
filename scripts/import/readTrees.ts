import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fromFile } from "geotiff";
import jpeg from "jpeg-js";
import { toUtm } from "#core/algorithms/roads/utm.ts";
import type { Point } from "#core/data/roads.ts";
import { chamfer, photoMargin } from "#core/regensburg/groundPhoto.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import type { Canopy, Crown } from "#core/regensburg/canopy.ts";

// The grid of one map tile, with a rim that shows whole crowns on its edge.
export const rim = 10;
export const cell = 0.25;
export const cells = Math.round((tileSize + 2 * rim) / cell);

const utm = (x: number, z: number) => toUtm({ lng: 12.13 + x / 72945, lat: 49.028 - z / 111195 });
/** Kilometre squares of the survey that a tile needs. */
export function squaresOf(i: number, j: number) {
  const names = new Set<string>();
  for (const x of [-rim - 2, tileSize + rim + 2]) for (const z of [-rim - 2, tileSize + rim + 2]) names.add(utm(i * tileSize + x, j * tileSize + z).map((n) => Math.floor(n / 1000)).join("_"));
  return [...names];
}

type Raster = { at: (east: number, north: number) => number };
// One window of the survey, joined from up to four squares.
async function raster(folder: string, kind: "dom" | "dgm", metres: number, [e0, n0, e1, n1]: [number, number, number, number]): Promise<Raster> {
  const [width, height] = [Math.round((e1 - e0) / metres), Math.round((n1 - n0) / metres)];
  const values = new Float32Array(width * height).fill(NaN);
  for (let e = Math.floor(e0 / 1000); e * 1000 < e1; e++)
    for (let n = Math.floor(n0 / 1000); n * 1000 < n1; n++) {
      const file = await fromFile(join(folder, `${kind}_${e}_${n}.tif`));
      const image = await file.getImage();
      const [west, north] = image.getOrigin() as [number, number];
      const none = image.getGDALNoData();
      const [u0, u1] = [Math.max(0, Math.round((e0 - west) / metres)), Math.min(image.getWidth(), Math.round((e1 - west) / metres))];
      const [v0, v1] = [Math.max(0, Math.round((north - n1) / metres)), Math.min(image.getHeight(), Math.round((north - n0) / metres))];
      const [band] = (await image.readRasters({ window: [u0, v0, u1, v1] })) as unknown as [Float32Array];
      const [a, b] = [Math.round((west - e0) / metres), Math.round((n1 - north) / metres)];
      for (let v = v0; v < v1; v++)
        for (let u = u0; u < u1; u++) {
          const value = band[(v - v0) * (u1 - u0) + u - u0]!;
          if (value !== none) values[(v + b) * width + u + a] = value;
        }
      await file.close();
    }
  // Values belong to the middle of a pixel.
  return {
    at(east, north) {
      const [x, y] = [(east - e0) / metres - 0.5, (n1 - north) / metres - 0.5];
      const [u, v] = [Math.max(0, Math.min(width - 2, Math.floor(x))), Math.max(0, Math.min(height - 2, Math.floor(y)))];
      const [s, t] = [x - u, y - v];
      const k = v * width + u;
      return (values[k]! * (1 - s) + values[k + 1]! * s) * (1 - t) + (values[k + width]! * (1 - s) + values[k + width + 1]! * s) * t;
    },
  };
}

/** Height of everything above the ground, on the grid of a map tile. */
export async function readCanopy(folder: string, i: number, j: number) {
  const [x0, z0] = [i * tileSize - rim, j * tileSize - rim];
  const size = tileSize + 2 * rim;
  // Flat enough to interpolate between the corners.
  const corners = [utm(x0, z0), utm(x0 + size, z0), utm(x0, z0 + size), utm(x0 + size, z0 + size)] as const;
  const [east, north] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
  const box: [number, number, number, number] = [Math.floor(Math.min(...east)) - 2, Math.floor(Math.min(...north)) - 2, Math.ceil(Math.max(...east)) + 2, Math.ceil(Math.max(...north)) + 2];
  const [top, ground] = await Promise.all([raster(folder, "dom", 0.2, box), raster(folder, "dgm", 1, box)]);
  const height = new Float32Array(cells * cells);
  for (let v = 0; v < cells; v++)
    for (let u = 0; u < cells; u++) {
      const [s, t] = [(u + 0.5) / cells, (v + 0.5) / cells];
      const [e, n] = [0, 1].map((c) => (corners[0][c]! * (1 - s) + corners[1][c]! * s) * (1 - t) + (corners[2][c]! * (1 - s) + corners[3][c]! * s) * t) as [number, number];
      const h = top.at(e, n) - ground.at(e, n);
      height[v * cells + u] = Number.isFinite(h) ? Math.max(0, h) : 0;
    }
  return height;
}

export type Photo = { width: number; height: number; data: Uint8Array };
export function photoShelf(folder: string) {
  const shelf = new Map<string, Promise<Photo | undefined>>();
  return (i: number, j: number) => {
    const key = `${i}_${j}`;
    let photo = shelf.get(key);
    if (!photo) {
      photo = readFile(join(folder, key + ".jpg")).then((b) => jpeg.decode(b, { useTArray: true }) as Photo, () => undefined);
      shelf.set(key, photo);
      if (shelf.size > 40) shelf.delete(shelf.keys().next().value!);
    }
    return photo;
  };
}
/** Colours on the grid of a map tile, its rim from the neighbours. Zero where no photo is. */
export async function readColours(photo: ReturnType<typeof photoShelf>, i: number, j: number) {
  const out = new Uint8Array(cells * cells * 3);
  const around = await Promise.all([-1, 0, 1].flatMap((b) => [-1, 0, 1].map((a) => photo(i + a, j + b))));
  for (let v = 0; v < cells; v++)
    for (let u = 0; u < cells; u++) {
      const [x, z] = [(u + 0.5) * cell - rim, (v + 0.5) * cell - rim];
      const own = Math.min(x, z) > -photoMargin && Math.max(x, z) < tileSize + photoMargin;
      const [a, b] = own ? [0, 0] : [Math.floor(x / tileSize), Math.floor(z / tileSize)];
      const p = around[(b + 1) * 3 + a + 1];
      if (!p) continue;
      const scale = p.width / (tileSize + 2 * photoMargin);
      const k = (Math.floor((z - b * tileSize + photoMargin) * scale) * p.width + Math.floor((x - a * tileSize + photoMargin) * scale)) * 4;
      out.set(p.data.subarray(k, k + 3), (v * cells + u) * 3);
    }
  return out;
}
/** 2 for leaves, 1 for colours of a blue spruce or a dark red tree, otherwise 0. */
export function leafiness(r: number, g: number, b: number) {
  const sum = r + g + b + 1;
  // Shade on asphalt is as green as a dark tree, but bluer.
  const dark = sum < 215;
  if (2 * g - r - b > 0.06 * sum && g - b > (dark ? 0.1 : 0.07) * sum) return 2;
  const [blue, red] = [!dark && 2 * g - r - b > 0.06 * sum && r > b * 0.98, sum < 290 && r > b * 1.04 && g - b > 0.015 * sum];
  return blue || red ? 1 : 0;
}

/** Rings and wide lines on the grid of a tile, drawn as cells. */
export function stencil(i: number, j: number) {
  const mask = new Uint8Array(cells * cells);
  const at = ([x, z]: Point): Point => [(x - i * tileSize + rim) / cell, (z - j * tileSize + rim) / cell];
  return {
    mask,
    ring(outline: Point[]) {
      const ring = outline.map(at);
      const [low, high] = [Math.max(0, Math.ceil(Math.min(...ring.map((p) => p[1])) - 0.5)), Math.min(cells - 1, Math.floor(Math.max(...ring.map((p) => p[1])) - 0.5))];
      for (let v = low; v <= high; v++) {
        const cuts: number[] = [];
        ring.forEach((a, k) => {
          const b = ring[(k + 1) % ring.length]!;
          if (a[1] > v + 0.5 !== b[1] > v + 0.5) cuts.push(a[0] + ((v + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
        });
        cuts.sort((a, b) => a - b);
        for (let k = 1; k < cuts.length; k += 2) for (let u = Math.max(0, Math.ceil(cuts[k - 1]! - 0.5)); u <= Math.min(cells - 1, cuts[k]! - 0.5); u++) mask[v * cells + u] = 1;
      }
    },
    line(points: Point[], half: number) {
      for (let k = 1; k < points.length; k++) {
        const [a, b] = [points[k - 1]!, points[k]!];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const [nx, nz] = [(-(b[1] - a[1]) / length) * half, ((b[0] - a[0]) / length) * half];
        this.ring([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]);
      }
    },
  };
}

export function toField(height: Float32Array, colours: Uint8Array, houses: Uint8Array): Canopy {
  const green = new Uint8Array(cells * cells);
  for (let k = 0; k < green.length; k++) {
    const [r, g, b] = [colours[k * 3]!, colours[k * 3 + 1]!, colours[k * 3 + 2]!];
    // Outside the photos the height alone decides. Only the rim lies there.
    green[k] = r + g + b === 0 ? (height[k]! > 3 ? 2 : 0) : leafiness(r, g, b);
  }
  return { cells, cell, height, green, house: chamfer(Float32Array.from(houses, (h) => (h ? 0 : 1e6)), cells, cell) };
}

export type Seen = Crown & { colour: [number, number, number]; conifer: boolean; deep: boolean };
/** Colour, kind and surroundings of every crown. */
export function describe(crowns: Crown[], regions: Int32Array, height: Float32Array, colours: Uint8Array): Seen[] {
  const pixels: number[][] = crowns.map(() => []);
  for (let k = 0; k < regions.length; k++) if (regions[k]! >= 0 && colours[k * 3]! + colours[k * 3 + 1]! + colours[k * 3 + 2]! > 0) pixels[regions[k]!]!.push(k);
  return crowns.map((crown, c) => {
    // The lit half of the crown, without the shade between the branches.
    const list = pixels[c]!.map((k) => [colours[k * 3]!, colours[k * 3 + 1]!, colours[k * 3 + 2]!] as const).sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
    const lit = list.slice(Math.floor(list.length * 0.4), Math.ceil(list.length * 0.95));
    const colour = [0, 1, 2].map((n) => (lit.length ? lit.reduce((s, p) => s + p[n]!, 0) / lit.length : [80, 98, 62][n]!)) as [number, number, number];
    let high = 0,
      all = 0;
    for (let q = 0; q < 48; q++) {
      const [a, away] = [q * 2.399963, 13 * Math.sqrt((q + 0.5) / 48)];
      const [u, v] = [Math.floor((crown.x + Math.cos(a) * away) / cell), Math.floor((crown.z + Math.sin(a) * away) / cell)];
      if (u < 0 || v < 0 || u >= cells || v >= cells) continue;
      all++;
      if (height[v * cells + u]! > 5) high++;
    }
    // A cone falls evenly from its tip to its rim, a round crown only at the
    // rim. Most conifers are also bluer and darker than leafy trees.
    const fall = (crown.pointed * crown.radius) / crown.height;
    const blue = colour[2] / colour[1];
    const slim = crown.height / crown.radius;
    const dull = blue > 0.85 || (colour[0] + colour[1] + colour[2]) / 3 < 98;
    const conifer = !crown.bush && dull && crown.height > 8 && crown.radius > 1.1 && slim > 2.5 && ((fall > 0.52 && blue > 0.68) || (fall > 0.35 && slim > 4 && blue > 0.74));
    return { ...crown, colour, conifer, deep: !crown.bush && high > all * 0.93 };
  });
}
