import type { Road } from "../data/roads.ts";
import { distance } from "../algorithms/roads/geometry.ts";

// Heights from the laser scan of the Bavarian survey office (DGM1). They
// replace the global elevation model, whose samples are far too smooth for
// cuttings and embankments. Sampled by `npm run data:terrain`.
export type Survey = {
  columns: number;
  rows: number;
  heights: Float32Array; // Metres above 330 m on the grid of the city, NaN where nothing was measured.
  still: Uint8Array; // Level to a few centimetres, as only water is.
  roads: Map<number, Float32Array>; // Along the centre line of each way.
};

export const alongSpacing = 5;
export const roadLength = (road: Pick<Road, "points">) => road.points.reduce((n, p, i) => (i ? n + distance(road.points[i - 1]!, p) : 0), 0);
// The samples divide a way evenly, from its first point to its last.
export const alongCount = (length: number) => Math.max(1, Math.ceil(length / alongSpacing)) + 1;

export function surveyedRoad(survey: Survey, road: Road) {
  const heights = survey.roads.get(road.id);
  const length = roadLength(road);
  // A way that was edited after the survey was sampled uses the grid.
  if (!heights || !length || heights.length !== alongCount(length)) return;
  return (at: number) => {
    const u = Math.min(1, at / length) * (heights.length - 1);
    const k = Math.min(heights.length - 2, Math.floor(u));
    const y = heights[k]! + (heights[k + 1]! - heights[k]!) * (u - k);
    return Number.isNaN(y) ? undefined : y;
  };
}

// Fill squares without a survey from the old model. Both use different sea
// levels, so the difference at the rim fades out over some 200 m.
export function surveyedHeights(survey: Survey, old: number[][]) {
  const { columns, rows } = survey;
  const heights = survey.heights.slice();
  const offset = new Float32Array(heights.length);
  let rim: number[] = [];
  const height = (k: number) => old[Math.floor(k / columns)]![k % columns]! - 330;
  for (let k = 0; k < heights.length; k++) if (!Number.isNaN(heights[k]!)) (offset[k] = heights[k]! - height(k)), rim.push(k);
  if (rim.length === heights.length) return heights;
  while (rim.length) {
    const next: number[] = [];
    for (const k of rim)
      for (const d of [1, -1, columns, -columns]) {
        const n = k + d;
        if (n < 0 || n >= heights.length || Math.abs((n % columns) - (k % columns)) > 1 || !Number.isNaN(heights[n]!)) continue;
        offset[n] = offset[k]! * 0.9;
        heights[n] = height(n) + offset[n]!;
        next.push(n);
      }
    rim = next;
  }
  return Number.isNaN(heights[0]!) ? Float32Array.from(heights, (h, k) => (Number.isNaN(h) ? height(k) : h)) : heights;
}
