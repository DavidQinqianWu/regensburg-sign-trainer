import type { MapData, Road } from "../data/roads.ts";
import type { Terrain } from "./terrain.ts";

// The export has no water layer. The rivers still show up in the terrain as
// flat channels, so follow them outwards from under the long bridges.
export function findWater(t: Terrain, city: MapData) {
  const { columns, rows, heights, spacing, origin } = t;
  const level = new Float32Array(columns * rows).fill(NaN);
  const paved = new Uint8Array(columns * rows);
  const cell = (x: number, z: number) => {
    const i = Math.round(origin[0] + x / spacing);
    const j = Math.round(origin[1] + z / spacing);
    return i < 0 || j < 0 || i >= columns || j >= rows ? -1 : j * columns + i;
  };
  function* along(road: Road, step: number) {
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1]!,
        b = road.points[i]!;
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = 0; k <= n; k++) {
        const c = cell(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
        if (c >= 0) yield c;
      }
    }
  }
  let queue: number[] = [];
  for (const road of city.roads) {
    const cells = [...along(road, 6)];
    if (!cells.length) continue;
    if (!road.bridge) {
      if (!road.tunnel) for (const c of cells) paved[c] = 1;
      continue;
    }
    const lowest = cells.reduce((a, b) => (heights[b]! < heights[a]! ? b : a));
    const bank = Math.min(heights[cells[0]!]!, heights[cells.at(-1)!]!);
    // A river, rather than the street under a flyover.
    if (cells.length > 12 && heights[lowest]! < 3.5 && bank - heights[lowest]! > 2)
      queue.push(lowest);
  }
  for (const c of queue) level[c] = heights[c]!;
  while (queue.length) {
    const next: number[] = [];
    for (const c of queue) {
      const x = c % columns;
      for (const d of [1, -1, columns, -columns]) {
        const n = c + d;
        if (n < 0 || n >= level.length || Math.abs((n % columns) - x) > 1) continue;
        if (!Number.isNaN(level[n]!) || paved[n]) continue;
        const h = heights[n]!;
        // The Danube plain east of the harbour is almost level with the
        // river. Its banks are too low to rely on the step alone there.
        const east = (x - origin[0]) * spacing;
        // Beyond the mapped roads nothing confirms what is river.
        const south = Math.floor(n / columns) - origin[1] > 350;
        if (east > 3700 || east < (south ? -9300 : -7600)) continue;
        const plain = (x - origin[0]) * spacing > 1080 && Math.floor(n / columns) > origin[1] - 13;
        if (plain ? h > -2.55 || h - level[c]! < -1.5 : Math.abs(h - level[c]!) > 1.1)
          continue;
        level[n] = level[c]! * 0.97 + h * 0.03;
        next.push(n);
      }
    }
    queue = next;
  }
  // Lower the bed and extend the level by two samples, so the shoreline is
  // the line where the sloping bank meets the water.
  for (let i = 0; i < level.length; i++)
    if (!Number.isNaN(level[i]!)) heights[i] = Math.min(heights[i]!, level[i]!) - 1.6;
  // Roads along the bank stay dry, on a low embankment if necessary.
  const ring = [-columns - 1, -columns, -columns + 1, -1, 0, 1, columns - 1, columns, columns + 1];
  const dry = new Uint8Array(level.length);
  for (let c = 0; c < level.length; c++)
    if (paved[c]) for (const d of ring) if (Number.isNaN(level[c + d] ?? 0)) dry[c + d] = 1;
  for (let c = 0; c < level.length; c++) {
    if (!dry[c]) continue;
    let highest = -Infinity;
    for (let v = -4; v <= 4; v++)
      for (let u = -4; u <= 4; u++) {
        const l = level[c + v * columns + u];
        if (l !== undefined && l > highest) highest = l;
      }
    heights[c] = Math.max(heights[c]!, highest + 1.3);
  }
  for (let pass = 0; pass < 2; pass++) {
    const before = level.slice();
    for (let c = 0; c < level.length; c++) {
      if (!Number.isNaN(before[c]!) || dry[c]) continue;
      for (const d of [1, -1, columns, -columns]) {
        const v = before[c + d];
        if (v !== undefined && !Number.isNaN(v)) {
          level[c] = v;
          break;
        }
      }
    }
  }
  t.water = level;
}
