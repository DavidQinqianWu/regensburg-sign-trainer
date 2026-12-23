import type { Point } from "../data/roads.ts";
import { tileSize, type RoadMesher } from "./roadMesh.ts";

const size = 8;

// Whether a point lies on the asphalt as it is drawn, at about this height.
// Slower than the formula for `paved`, but it knows every filled corner and
// shoulder. Meant for the data build and for tests.
export function drawnRoad(mesher: RoadMesher) {
  const tiles = new Map<string, Map<number, number[]>>();
  const cell = (x: number, z: number) => (Math.floor(x / size) + 5000) * 20011 + Math.floor(z / size) + 5000;
  function open(i: number, j: number) {
    const key = i + ":" + j;
    let cells = tiles.get(key);
    if (cells) return cells;
    tiles.set(key, (cells = new Map()));
    const v = mesher.build(i, j).layers.asphalt;
    for (let k = 0; k < v.length; k += 9) {
      const xs = [v[k]!, v[k + 3]!, v[k + 6]!],
        zs = [v[k + 2]!, v[k + 5]!, v[k + 8]!];
      const triangle = v.slice(k, k + 9);
      for (let x = Math.floor(Math.min(...xs) / size); x <= Math.max(...xs) / size; x++)
        for (let z = Math.floor(Math.min(...zs) / size); z <= Math.max(...zs) / size; z++) {
          const c = cell(x * size, z * size);
          const list = cells.get(c);
          if (list) list.push(...triangle);
          else cells.set(c, [...triangle]);
        }
    }
    return cells;
  }
  return ([x, z]: Point, y: number) => {
    const c = cell(x, z);
    const [i, j] = [Math.floor(x / tileSize), Math.floor(z / tileSize)];
    // A triangle can reach across the border of its tile.
    for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const v = open(i + a, j + b).get(c);
      for (let k = 0; v && k < v.length; k += 9) {
        const side = (m: number, n: number) => (v[k + n]! - v[k + m]!) * (z - v[k + m + 2]!) - (v[k + n + 2]! - v[k + m + 2]!) * (x - v[k + m]!);
        const [p, q, r] = [side(0, 3), side(3, 6), side(6, 0)];
        if (((p > 0 && q > 0 && r > 0) || (p < 0 && q < 0 && r < 0)) && Math.abs(v[k + 1]! - y) < 2.5) return true;
      }
    }
    return false;
  };
}
