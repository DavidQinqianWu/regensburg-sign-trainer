import type { Point } from "../data/roads.ts";
import { inside, spread } from "./outline.ts";
import type { Xyz } from "./shell.ts";
import { unpackLine, type PackedBuilding, type PackedModel, type SurroundingsSource } from "./surroundings.ts";

// Measured buildings of the Bavarian survey office (LoD2, CC BY 4.0). They
// stand in for the OpenStreetMap outlines along the roads where they exist.
export type Lod2Source = { source: string; timestamp: string; buildings: PackedBuilding[] };

// Corners are metres east and south of the map origin and above the ground
// of the building.
export type Model = { walls: Xyz[][]; roofs: Xyz[][] };

export function packModel({ walls, roofs }: Model, roofColour = "", ground?: PackedModel[4]): PackedModel {
  const known = new Map<string, number>();
  const corners: number[] = [];
  const last = [0, 0, 0];
  const pack = (faces: Xyz[][]) =>
    faces.flatMap((face) => {
      const at = face.map(([x, y, z]) => {
        const p = [x, z, y].map((n) => Math.round(n * 10) + 0);
        const key = p.join();
        if (!known.has(key)) {
          known.set(key, known.size);
          corners.push(...p.map((n, k) => n - last[k]!));
          last.splice(0, 3, ...p);
        }
        return known.get(key)!;
      });
      // Corners closer than a decimetre have become one.
      const ring = at.filter((n, i) => n !== at[(i + 1) % at.length]);
      return ring.length > 2 ? [ring.length, ...ring] : [];
    });
  const [w, r] = [pack(walls), pack(roofs)];
  return ground ? [roofColour, corners, w, r, ground] : [roofColour, corners, w, r];
}
export function unpackModel([, packed, walls, roofs]: PackedModel): Model {
  const corners: Xyz[] = [];
  let [x, z, y] = [0, 0, 0];
  for (let i = 0; i < packed.length; i += 3) corners.push([(x += packed[i]!) / 10, (y += packed[i + 2]!) / 10, (z += packed[i + 1]!) / 10]);
  const unpack = (list: number[]) => {
    const out: Xyz[][] = [];
    for (let i = 0; i < list.length; i += list[i]! + 1) out.push(list.slice(i + 1, i + 1 + list[i]!).map((n) => corners[n]!));
    return out;
  };
  return { walls: unpack(walls), roofs: unpack(roofs) };
}

// Finds the outlines around a point without looking at all of them.
const cell = 40;
export function outlineIndex(outlines: Point[][]) {
  const cells = new Map<string, number[]>();
  const boxes = outlines.map((ring, k) => {
    const [xs, zs] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
    const box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const;
    const [i0, i1, j0, j1] = box.map((v) => Math.floor(v / cell)) as [number, number, number, number];
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const list = cells.get(i + ":" + j);
        if (list) list.push(k);
        else cells.set(i + ":" + j, [k]);
      }
    return box;
  });
  const at = ([x, z]: Point) => (cells.get(Math.floor(x / cell) + ":" + Math.floor(z / cell)) ?? []).filter((k) => {
      const [x0, x1, z0, z1] = boxes[k]!;
      return x >= x0 && x <= x1 && z >= z0 && z <= z1 && inside(outlines[k]!, [x, z]);
    });
  // Rules out most of the town without unpacking it.
  const near = (x: number, z: number) => {
    const [i, j] = [Math.floor(x / cell), Math.floor(z / cell)];
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (cells.has(a + ":" + b)) return true;
    return false;
  };
  return { at, near };
}

// Leaves out what the measured buildings already show. Outlines without a
// measured building stay, such as houses that are newer than the survey.
export function withModels(source: SurroundingsSource, lod2?: Lod2Source): SurroundingsSource {
  if (!lod2?.buildings.length) return source;
  const { at, near } = outlineIndex(lod2.buildings.map((b) => unpackLine(b[5])));
  const rest = source.buildings.filter((b) => {
    if (b[5].length < 6 || !near(b[5][0]! / 10, b[5][1]! / 10)) return true;
    const points = spread(unpackLine(b[5]), 5);
    return points.filter((p) => at(p).length).length < points.length * 0.3;
  });
  return { ...source, credit: lod2.source, buildings: [...rest, ...lod2.buildings] };
}
