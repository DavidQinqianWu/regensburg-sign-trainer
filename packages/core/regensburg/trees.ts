import { tileSize } from "./roadMesh.ts";

// Trees and bushes measured from above: the surface model of the Bavarian
// survey office minus its terrain model, with colours from the aerial photo
// (all CC BY 4.0). They replace the few mapped trees where they exist.
export const plantKinds = ["leafy", "conifer", "bush"] as const;
export type PlantKind = (typeof plantKinds)[number];
export type MeasuredTree = {
  x: number; // Local metres of the middle of the crown.
  z: number;
  height: number;
  radius: number;
  kind: PlantKind;
  deep: boolean; // Crowns all around it, as in the middle of a wood.
  colour: number; // Index of the colour as seen from above.
};
// Five numbers a tree: steps east and south in decimetres, the first ones from
// the corner of the tile, then height, radius and look.
export type TreesSource = {
  source: string;
  licence: string;
  timestamp: string;
  colours: string[];
  tiles: [i: number, j: number, trees: number[]][];
};

const strip = 80; // Decimetres. Neighbours in the file are neighbours outside.
export function packTrees(i: number, j: number, trees: MeasuredTree[]): number[] {
  const rows = trees.map((t) => {
    const [x, z] = [t.x - i * tileSize, t.z - j * tileSize].map((n) => Math.round(n * 10)) as [number, number];
    return { x, z, row: Math.floor(z / strip), t };
  });
  rows.sort((a, b) => a.row - b.row || (a.row % 2 ? b.x - a.x : a.x - b.x) || a.z - b.z);
  let [x, z] = [0, 0];
  return rows.flatMap((r) => {
    const steps = [r.x - x, r.z - z];
    [x, z] = [r.x, r.z];
    return [...steps, Math.round(r.t.height * 10), Math.round(r.t.radius * 10), r.t.colour * 8 + (r.t.deep ? 4 : 0) + plantKinds.indexOf(r.t.kind)];
  });
}
export function unpackTrees(i: number, j: number, packed: number[]): MeasuredTree[] {
  const out: MeasuredTree[] = [];
  let [x, z] = [i * tileSize * 10, j * tileSize * 10];
  for (let k = 0; k + 4 < packed.length; k += 5) {
    x += packed[k]!;
    z += packed[k + 1]!;
    const look = packed[k + 4]!;
    out.push({ x: x / 10, z: z / 10, height: packed[k + 2]! / 10, radius: packed[k + 3]! / 10, kind: plantKinds[look & 3] ?? "leafy", deep: (look & 4) > 0, colour: look >> 3 });
  }
  return out;
}
