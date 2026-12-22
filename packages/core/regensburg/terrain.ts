import { clamp } from "../algorithms/roads/geometry.ts";
import type { Point } from "../data/roads.ts";

// The terrain is a regular grid of ground heights in metres, relative to
// 330 m above sea level like the rest of the trainer.
export type Terrain = {
  columns: number;
  rows: number;
  spacing: number;
  origin: Point; // Grid index of local [0, 0].
  heights: Float32Array;
  water: Float32Array; // Water level, NaN on dry land.
  relief?: Relief;
};

// Along the way to Bad Abbach the shape of the ground is known on a finer
// grid. It is stored as the difference to the grid above, for some of the
// square tiles in which the map is drawn.
export const reliefTile = 160,
  reliefStep = 5;
const reliefNodes = reliefTile / reliefStep + 1;
export type Relief = Map<number, Float32Array>;
export type PackedRelief = {
  source: string;
  timestamp: string;
  tiles: [number, number][];
  heights: string; // The samples of all tiles, in steps of 5 cm.
};
const tileKey = (i: number, j: number) => (i + 5000) * 10007 + j + 5000;

// One well inside the fine tiles, and zero at the border to all others, so
// that the ground has no step there.
export function reliefShare(has: (i: number, j: number) => boolean, [x, z]: Point) {
  const [i, j] = [Math.floor(x / reliefTile), Math.floor(z / reliefTile)];
  if (!has(i, j)) return 0;
  const [u, v] = [x - i * reliefTile, z - j * reliefTile];
  let gap = 40;
  for (const a of [-1, 0, 1])
    for (const b of [-1, 0, 1])
      if (!has(i + a, j + b)) gap = Math.min(gap, Math.hypot(a && (a < 0 ? u : reliefTile - u), b && (b < 0 ? v : reliefTile - v)));
  const t = gap / 40;
  return t * t * (3 - 2 * t);
}
export const reliefShareAt = (t: Terrain, p: Point) => (t.relief ? reliefShare((i, j) => t.relief!.has(tileKey(i, j)), p) : 0);

function reliefAt(relief: Relief, [x, z]: Point) {
  const [i, j] = [Math.floor(x / reliefTile), Math.floor(z / reliefTile)];
  const grid = relief.get(tileKey(i, j));
  if (!grid) return 0;
  const [u, v] = [(x - i * reliefTile) / reliefStep, (z - j * reliefTile) / reliefStep];
  const [p, q] = [Math.min(reliefNodes - 2, Math.floor(u)), Math.min(reliefNodes - 2, Math.floor(v))];
  const [a, b, k] = [u - p, v - q, q * reliefNodes + p];
  return (grid[k]! * (1 - a) + grid[k + 1]! * a) * (1 - b) + (grid[k + reliefNodes]! * (1 - a) + grid[k + reliefNodes + 1]! * a) * b;
}

// Terrarium zoom 13 sample spacing at this latitude.
export const terrainSpacing = 12.51573;

function sample(t: Terrain, grid: Float32Array, [x, z]: Point) {
  const u = clamp(t.origin[0] + x / t.spacing, 0, t.columns - 1.001);
  const v = clamp(t.origin[1] + z / t.spacing, 0, t.rows - 1.001);
  const i = Math.floor(u),
    j = Math.floor(v);
  const a = u - i,
    b = v - j;
  const k = j * t.columns + i;
  return (
    (grid[k]! * (1 - a) + grid[k + 1]! * a) * (1 - b) +
    (grid[k + t.columns]! * (1 - a) + grid[k + t.columns + 1]! * a) * b
  );
}
export const groundHeight = (t: Terrain, p: Point) => sample(t, t.heights, p) + (t.relief ? reliefAt(t.relief, p) : 0);

// Undefined away from the river. Interpolates only between wet samples.
export function waterLevel(t: Terrain, p: Point) {
  const level = sample(t, t.water, p);
  return Number.isNaN(level) ? undefined : level;
}

export type PackedTerrain = {
  columns: number;
  rows: number;
  origin: Point;
  heights: string; // One signed byte per sample, decimetres to the last one.
  water: number[]; // Alternating dry / wet run lengths.
  levels: string; // Water levels of the wet samples, packed the same way.
};

function packBytes(values: ArrayLike<number>, perMetre = 10) {
  const bytes = new Uint8Array(values.length);
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    const step = clamp(Math.round(values[i]! * perMetre) - last, -127, 127);
    last += step;
    bytes[i] = step + 128;
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
function unpackBytes(text: string, perMetre = 10) {
  const raw = atob(text);
  const out = new Float32Array(raw.length);
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    last += raw.charCodeAt(i) - 128;
    out[i] = last / perMetre;
  }
  return out;
}

export function packTerrain(t: Terrain): PackedTerrain {
  const water: number[] = [];
  const levels: number[] = [];
  let wet = false,
    run = 0;
  for (const level of t.water) {
    const now = !Number.isNaN(level);
    if (now) levels.push(level);
    if (now !== wet) {
      water.push(run);
      run = 0;
      wet = now;
    }
    run++;
  }
  water.push(run);
  const { columns, rows, origin } = t;
  return {
    columns,
    rows,
    origin,
    heights: packBytes(t.heights),
    water,
    levels: packBytes(levels),
  };
}

export function unpackTerrain(p: PackedTerrain): Terrain {
  const { columns, rows, origin } = p;
  const water = new Float32Array(columns * rows).fill(NaN);
  const levels = unpackBytes(p.levels);
  let at = 0,
    next = 0;
  for (const [i, run] of p.water.entries()) {
    if (i % 2)
      for (let k = 0; k < run; k++) water[at + k] = levels[next++]!;
    at += run;
  }
  return {
    columns,
    rows,
    origin,
    spacing: terrainSpacing,
    heights: unpackBytes(p.heights),
    water,
  };
}

// The samples of a tile start at its north-west corner and include both edges.
export function packRelief(source: string, timestamp: string, tiles: [number, number][], at: (p: Point) => number): PackedRelief {
  const heights = tiles.flatMap(([i, j]) => Array.from({ length: reliefNodes ** 2 }, (_, k) => at([i * reliefTile + (k % reliefNodes) * reliefStep, j * reliefTile + Math.floor(k / reliefNodes) * reliefStep])));
  return { source, timestamp, tiles, heights: packBytes(heights, 20) };
}
export function unpackRelief(p: PackedRelief): Relief {
  const heights = unpackBytes(p.heights, 20);
  return new Map(p.tiles.map(([i, j], k) => [tileKey(i, j), heights.subarray(k * reliefNodes ** 2, (k + 1) * reliefNodes ** 2)]));
}
