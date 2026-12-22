import { clamp } from "../algorithms/roads/geometry.ts";
import { roadWidth } from "../algorithms/roads/lanes.ts";
import type { Point, Road } from "../data/roads.ts";
import { groundHeight, reliefShareAt, type Terrain } from "./terrain.ts";

const cellSize = 32;
// Roads further apart than this vertically belong to different levels.
export const levelGap = 2.8;

export type Strip = {
  road: Road;
  i: number;
  x: number;
  z: number;
  ux: number; // Unit vector along the segment.
  uz: number;
  length: number;
  half: number;
  heights: number[];
};
export function heightOn(s: Strip, ahead: number) {
  const n = s.heights.length - 1;
  const at = clamp((ahead / s.length) * n, 0, n);
  const k = Math.min(n - 1, Math.floor(at));
  return s.heights[k]! + (s.heights[k + 1]! - s.heights[k]!) * (at - k);
}

// One continuous driving surface out of many road profiles. Near a junction
// the profiles of all arms blend, so the asphalt has no steps, while a road
// passing above or below keeps out of it.
export function createSurface(roads: Road[], terrain: Terrain) {
  const cells = new Map<number, Strip[]>();
  const byRoad = new Map<Road, Strip[]>();
  const reach = 20;
  const cell = (n: number) => Math.floor(n / cellSize);
  const key = (i: number, j: number) => (i + 5000) * 10007 + j + 5000;
  for (const road of roads) {
    const strips: Strip[] = [];
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]!,
        b = road.points[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!length) continue;
      const s: Strip = {
        road,
        i,
        x: a[0],
        z: a[1],
        ux: (b[0] - a[0]) / length,
        uz: (b[1] - a[1]) / length,
        length,
        half: roadWidth(road) / 2,
        heights: road.profileHeights![i]!,
      };
      strips.push(s);
      for (let u = cell(Math.min(a[0], b[0]) - reach); u <= cell(Math.max(a[0], b[0]) + reach); u++)
        for (let v = cell(Math.min(a[1], b[1]) - reach); v <= cell(Math.max(a[1], b[1]) + reach); v++) {
          // Skip corners of the box that a long diagonal never comes near.
          const mx = (u + 0.5) * cellSize - a[0],
            mz = (v + 0.5) * cellSize - a[1];
          const along = clamp(mx * s.ux + mz * s.uz, 0, length);
          if (Math.hypot(mx - along * s.ux, mz - along * s.uz) > cellSize * 0.71 + reach) continue;
          const k = key(u, v);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k)!.push(s);
        }
    }
    byRoad.set(road, strips);
  }
  const none: Strip[] = [];
  const near = (x: number, z: number) => cells.get(key(cell(x), cell(z))) ?? none;

  function onRoad(x: number, z: number, road: Road) {
    let best = Infinity,
      height = NaN;
    for (const s of byRoad.get(road) ?? none) {
      const dx = x - s.x,
        dz = z - s.z;
      const ahead = clamp(dx * s.ux + dz * s.uz, 0, s.length);
      const gap = Math.hypot(dx - ahead * s.ux, dz - ahead * s.uz);
      if (gap < best) {
        best = gap;
        height = heightOn(s, ahead);
      }
    }
    return height;
  }
  // Blend every road at about the given height, weighted by distance.
  function level(x: number, z: number, about: number) {
    let sum = 0,
      total = 0;
    for (const s of near(x, z)) {
      const dx = x - s.x,
        dz = z - s.z;
      const ahead = clamp(dx * s.ux + dz * s.uz, 0, s.length);
      const ex = dx - ahead * s.ux,
        ez = dz - ahead * s.uz;
      const range = s.half + 9;
      const squared = ex * ex + ez * ez;
      if (squared >= range * range) continue;
      const height = heightOn(s, ahead);
      if (Math.abs(height - about) > levelGap) continue;
      const fade = 1 - Math.sqrt(squared) / range;
      const weight = (fade * fade) / (squared + 0.4);
      sum += weight * height;
      total += weight;
    }
    return total ? sum / total : about;
  }
  const ground = ([x, z]: Point) => groundHeight(terrain, [x, z]);
  // How far the ground is known in detail here, from 0 to 1.
  const detail = (p: Point) => reliefShareAt(terrain, p);
  function height(p: Point, road?: Road) {
    const about = road ? onRoad(p[0], p[1], road) : NaN;
    return Number.isNaN(about) ? ground(p) : level(p[0], p[1], about);
  }
  return { near, level, onRoad, height, ground, detail, strips: (road: Road) => byRoad.get(road) ?? none };
}
export type Surface = ReturnType<typeof createSurface>;
