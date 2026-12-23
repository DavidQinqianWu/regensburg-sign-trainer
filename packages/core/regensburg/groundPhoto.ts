import type { Point } from "../data/roads.ts";
import { tileSize, type Layer, type TileMesh } from "./roadMesh.ts";
import { unpackLine, type PackedBuilding } from "./surroundings.ts";

// Aerial photos of the ground, one picture per map tile. A picture reaches a
// few metres beyond its tile, so that filtering and the banks of a road on
// the border find real pixels there instead of a smeared last row.
export const photoMargin = 4;
export type GroundIndex = {
  source: string;
  licence: string;
  fetched: string;
  margin: number; // Metres beyond each side of the tile.
  pixels: number; // Width and height of every picture.
  tiles: [i: number, j: number][];
};

// Scenery only. Without photos the drawn ground stays, so a failure is no error.
export async function loadGroundIndex(request: typeof fetch = fetch) {
  try {
    const response = await request("ground/index.json");
    const index = response.ok ? ((await response.json()) as GroundIndex) : undefined;
    return index?.tiles?.length ? index : undefined;
  } catch {
    return undefined;
  }
}
export const photoPath = (i: number, j: number) => `ground/${i}_${j}.jpg`;

/** Degrees. Local metres are linear in both, so a picture needs no warping. */
export type Bounds = { west: number; south: number; east: number; north: number };
export function photoBounds(i: number, j: number, margin = photoMargin): Bounds {
  const [x0, z0] = [i * tileSize - margin, j * tileSize - margin];
  const size = tileSize + 2 * margin;
  const lng = (x: number) => 12.13 + x / 72945,
    lat = (z: number) => 49.028 - z / 111195;
  return { west: lng(x0), east: lng(x0 + size), north: lat(z0), south: lat(z0 + size) };
}

/** Tiles that come within reach of a line, in the order of the drive. */
export function tilesAlong(line: Point[], reach: number) {
  const found = new Map<string, [number, number]>();
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1]!, line[k]!];
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
    for (let s = 0; s <= steps; s++) {
      const x = a[0] + ((b[0] - a[0]) * s) / steps,
        z = a[1] + ((b[1] - a[1]) * s) / steps;
      const cell = (n: number) => Math.floor(n / tileSize);
      for (let i = cell(x - reach); i <= cell(x + reach); i++)
        for (let j = cell(z - reach); j <= cell(z + reach); j++) if (toTile(x, z, i, j) <= reach) found.set(i + ":" + j, [i, j]);
    }
  }
  return [...found.values()];
}
function toTile(x: number, z: number, i: number, j: number) {
  const away = (n: number, k: number) => Math.max(k * tileSize - n, 0, n - (k + 1) * tileSize);
  return Math.hypot(away(x, i), away(z, j));
}

// Where the photo gives way to the drawn map. The first byte of a cell is the
// distance to the nearest drawn surface or house, the second one fades out
// towards tiles without a photo. The third one marks the few metres between a
// pavement and a house front. Crowns and shadows hide them from above, and in
// a town they are paved.
export const coverCell = 0.5;
export const coverReach = 4; // Metres at a byte value of 255.
const rimWidth = 30;
const hard: Layer[] = ["asphalt", "shared", "paving", "cycle", "kerb", "gravel", "concrete", "island"];

export function createGroundCover(i: number, j: number, margin = photoMargin) {
  const n = Math.round((tileSize + 2 * margin) / coverCell);
  const [x0, z0] = [i * tileSize - margin, j * tileSize - margin];
  const drawn = new Uint8Array(n * n); // 1 below a drawn surface, 2 below a house.
  const bytes = new Uint8Array(n * n * 4);
  let stale = true;
  const first = (v: number) => Math.max(0, Math.ceil(v / coverCell - 0.5)),
    last = (v: number) => Math.min(n - 1, Math.floor(v / coverCell - 0.5));

  /** Triangles as x, y, z triples in map metres. */
  function surfaces(p: ArrayLike<number>, buried?: (x: number, y: number, z: number) => boolean) {
    for (let k = 0; k < p.length; k += 9) {
      const [ax, az, bx, bz, cx, cz] = [p[k]! - x0, p[k + 2]! - z0, p[k + 3]! - x0, p[k + 5]! - z0, p[k + 6]! - x0, p[k + 8]! - z0];
      const [u0, u1] = [first(Math.min(ax, bx, cx)), last(Math.max(ax, bx, cx))];
      const [v0, v1] = [first(Math.min(az, bz, cz)), last(Math.max(az, bz, cz))];
      if (u0 > u1 || v0 > v1 || buried?.(p[k]!, p[k + 1]!, p[k + 2]!)) continue;
      for (let v = v0; v <= v1; v++)
        for (let u = u0; u <= u1; u++) {
          const x = (u + 0.5) * coverCell,
            z = (v + 0.5) * coverCell;
          const a = (bx - ax) * (z - az) - (bz - az) * (x - ax),
            b = (cx - bx) * (z - bz) - (cz - bz) * (x - bx),
            c = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
          if (((a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0)) && !drawn[v * n + u]) {
            drawn[v * n + u] = 1;
            stale = true;
          }
        }
    }
  }
  // Roofs reach over the walls and lean outwards in an aerial photo, so the
  // ground beside a house needs the same distance as a road.
  function house(outline: Point[]) {
    for (let v = first(Math.min(...outline.map((p) => p[1])) - z0); v <= last(Math.max(...outline.map((p) => p[1])) - z0); v++) {
      const z = z0 + (v + 0.5) * coverCell;
      const cuts: number[] = [];
      outline.forEach((a, k) => {
        const b = outline[(k + 1) % outline.length]!;
        if (a[1] > z !== b[1] > z) cuts.push(a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1]) - x0);
      });
      cuts.sort((a, b) => a - b);
      for (let k = 1; k < cuts.length; k += 2)
        for (let u = first(cuts[k - 1]!); u <= last(cuts[k]!); u++) {
          drawn[v * n + u] = 2;
          stale = true;
        }
    }
  }
  /** Bytes for the shader. `has` tells whether a neighbouring tile has a photo. */
  function settle(has: (i: number, j: number) => boolean, dense?: (p: Point) => number) {
    const far = new Float32Array(n * n),
      wall = new Float32Array(n * n);
    for (let k = 0; k < far.length; k++) [far[k], wall[k]] = [drawn[k] === 1 ? 0 : 1e6, drawn[k] === 2 ? 0 : 1e6];
    chamfer(far, n, coverCell);
    chamfer(wall, n, coverCell);
    // Squared distance of each column and row to the three tiles in line.
    const away = [-1, 0, 1].map((k) => Float32Array.from({ length: n }, (_, u) => toTile((u + 0.5) * coverCell - margin, 0, k, 0) ** 2));
    const missing: [Float32Array, Float32Array][] = [];
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) if (!has(i + a, j + b)) missing.push([away[a + 1]!, away[b + 1]!]);
    for (let v = 0; v < n; v++)
      for (let u = 0; u < n; u++) {
        const k = v * n + u;
        let nearest = rimWidth * rimWidth;
        for (const [column, row] of missing) nearest = Math.min(nearest, column[u]! + row[v]!);
        const rim = Math.sqrt(nearest) / rimWidth;
        // From the middle of the last drawn cell to its edge.
        const gap = Math.max(0, Math.min(far[k]!, wall[k]!) - coverCell / 2);
        bytes[k * 4] = Math.min(255, (gap * 255) / coverReach);
        bytes[k * 4 + 1] = rim * 255;
        const between = far[k]! + wall[k]!;
        const yard = between < 11 && dense ? Math.min(1, (11 - between) / 3) * dense([x0 + (u + 0.5) * coverCell, z0 + (v + 0.5) * coverCell]) : 0;
        bytes[k * 4 + 2] = yard * 255;
      }
    stale = false;
    return bytes;
  }
  return {
    cells: n,
    surfaces,
    house,
    settle,
    bytes,
    get stale() {
      return stale;
    },
    outdate: () => (stale = true),
  };
}
export type GroundCover = ReturnType<typeof createGroundCover>;

/** Distances to the nearest seed on a square grid, in two sweeps. */
export function chamfer(d: Float32Array, n: number, cell: number) {
  const across = cell * Math.SQRT2;
  // Runs for every new map tile while driving, so without any calls inside.
  for (const way of [1, -1]) {
    const start = way > 0 ? 0 : n - 1;
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const k = (start + way * r) * n + start + way * c;
        let best = d[k]!;
        if (c && d[k - way]! + cell < best) best = d[k - way]! + cell;
        if (r) {
          const above = k - way * n;
          if (d[above]! + cell < best) best = d[above]! + cell;
          if (c && d[above - way]! + across < best) best = d[above - way]! + across;
          if (c < n - 1 && d[above + way]! + across < best) best = d[above + way]! + across;
        }
        d[k] = best;
      }
  }
  return d;
}

/** Mark everything a tile draws on the ground. Roads in a tunnel leave no trace. */
export function markDrawn(cover: GroundCover, i: number, j: number, { layers, ground }: TileMesh) {
  const step = 5,
    n = tileSize / step;
  const at = (v: number, k: number) => Math.min(n, Math.max(0, Math.round((v - k * tileSize) / step)));
  const buried = (x: number, y: number, z: number) => y < ground.positions[(at(z, j) * (n + 1) + at(x, i)) * 3 + 1]! - 2.5;
  for (const layer of hard) cover.surfaces(layers[layer], buried);
}

/** Outlines of the houses on each tile that has a photo, margin included. */
export function housesByTile(buildings: PackedBuilding[], has: (i: number, j: number) => boolean, margin = photoMargin) {
  const out = new Map<string, Point[][]>();
  for (const b of buildings) {
    const outline = unpackLine(b[5]);
    const range = (k: 0 | 1) => {
      const values = outline.map((p) => p[k]);
      return [Math.floor((Math.min(...values) - margin) / tileSize), Math.floor((Math.max(...values) + margin) / tileSize)] as const;
    };
    const [i0, i1] = range(0),
      [j0, j1] = range(1);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        if (!has(i, j)) continue;
        const key = i + ":" + j;
        if (!out.has(key)) out.set(key, []);
        out.get(key)!.push(outline);
      }
  }
  return out;
}
