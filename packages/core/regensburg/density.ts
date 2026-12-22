import type { Point } from "../data/roads.ts";
import { unpackLine, type PackedBuilding } from "./surroundings.ts";

const cell = 24;

// How built-up a place is, from 0 to 1. Squares and yards between the houses
// of a dense quarter are paved, gardens around single houses are not.
export function builtUp(buildings: PackedBuilding[]) {
  const cover = new Map<number, number>();
  const key = (i: number, j: number) => (i + 5000) * 10007 + j + 5000;
  for (const b of buildings) {
    const line = unpackLine(b.at(-1) as number[]);
    let area = 0,
      x = 0,
      z = 0;
    line.forEach((p, k) => {
      const q = line[(k + 1) % line.length]!;
      area += p[0] * q[1] - q[0] * p[1];
      x += p[0] / line.length;
      z += p[1] / line.length;
    });
    area = Math.abs(area / 2);
    // Spread large footprints over the cells they reach.
    const reach = Math.min(6, Math.floor(Math.sqrt(area) / 2 / cell));
    const share = area / (cell * cell * (2 * reach + 1) ** 2);
    const [i, j] = [Math.floor(x / cell), Math.floor(z / cell)];
    for (let a = i - reach; a <= i + reach; a++)
      for (let c = j - reach; c <= j + reach; c++) cover.set(key(a, c), (cover.get(key(a, c)) ?? 0) + share);
  }
  // Squares are open themselves, so the wider quarter counts as well.
  const mean = (i: number, j: number, r: number) => {
    let sum = 0;
    for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) sum += Math.min(1, cover.get(key(i + a, j + c)) ?? 0);
    return sum / (2 * r + 1) ** 2;
  };
  const known = new Map<number, number>();
  return ([x, z]: Point) => {
    const [i, j] = [Math.floor(x / cell), Math.floor(z / cell)];
    const k = key(i, j);
    let value = known.get(k);
    if (value === undefined) {
      const dense = Math.max((mean(i, j, 1) - 0.3) / 0.12, (mean(i, j, 3) - 0.27) / 0.08);
      known.set(k, (value = Math.min(1, Math.max(0, dense))));
    }
    return value;
  };
}
