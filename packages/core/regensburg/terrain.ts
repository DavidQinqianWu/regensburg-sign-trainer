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
};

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
export const groundHeight = (t: Terrain, p: Point) => sample(t, t.heights, p);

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

function packBytes(values: ArrayLike<number>) {
  const bytes = new Uint8Array(values.length);
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    const step = clamp(Math.round(values[i]! * 10) - last, -127, 127);
    last += step;
    bytes[i] = step + 128;
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
function unpackBytes(text: string) {
  const raw = atob(text);
  const out = new Float32Array(raw.length);
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    last += raw.charCodeAt(i) - 128;
    out[i] = last / 10;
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
