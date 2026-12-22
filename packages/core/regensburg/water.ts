import type { MapData, Road } from "../data/roads.ts";
import type { Terrain } from "./terrain.ts";

// The export has no water layer. The survey fills rivers with a level surface,
// so follow the level ground outwards from under the long bridges.
export function findWater(t: Terrain, city: MapData, still: Uint8Array) {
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
  // No street crosses the southern arm below the weir at Pfaffenstein.
  const arm = cell(-3152, 561);
  const starts: number[] = still[arm] ? [arm] : [];
  for (const road of city.roads) {
    const cells = [...along(road, 6)];
    if (!cells.length) continue;
    if (!road.bridge) {
      if (!road.tunnel) for (const c of cells) paved[c] = 1;
      continue;
    }
    // The survey connects the banks below a deck, and often there is a weir,
    // so look at the river on both sides.
    for (const c of cells)
      for (let v = -4; v <= 4; v++)
        for (let u = -4; u <= 4; u++) {
          const n = c + v * columns + u;
          if (still[n]) starts.push(n);
        }
  }
  const seen = new Uint8Array(level.length);
  const parts = starts.flatMap((start) => {
    if (seen[start]) return [];
    seen[start] = 1;
    const part = [start];
    for (const c of part)
      for (const d of [1, -1, columns, -columns]) {
        const n = c + d;
        if (n < 0 || n >= level.length || Math.abs((n % columns) - (c % columns)) > 1) continue;
        if (seen[n] || !still[n] || Math.abs(heights[n]! - heights[c]!) > 0.3) continue;
        seen[n] = 1;
        part.push(n);
      }
    return [part];
  });
  // Level fields and yards lie beside bridges too. A short piece of water
  // between two decks continues a river that was found already.
  const reach = 12;
  const joins = (part: number[]) =>
    part.some((c) => {
      for (let v = -reach; v <= reach; v += 2)
        for (let u = -reach; u <= reach; u += 2) if (Math.abs((level[c + v * columns + u] ?? NaN) - heights[c]!) < 0.6) return true;
      return false;
    });
  for (const part of parts.sort((a, b) => b.length - a.length)) if (part.length > 1500 || part[0] === arm || joins(part)) for (const c of part) level[c] = heights[c]!;
  // Lower the bed and extend the level by two samples, so the shoreline is
  // the line where the sloping bank meets the water.
  for (let i = 0; i < level.length; i++)
    if (!Number.isNaN(level[i]!)) heights[i] = Math.min(heights[i]!, level[i]!) - 1.6;
  // Roads along the bank stay dry, on a low bank if necessary.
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
    heights[c] = Math.max(heights[c]!, highest + 0.5);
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
