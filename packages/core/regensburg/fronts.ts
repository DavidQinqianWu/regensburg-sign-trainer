import type { Point } from "../data/roads.ts";
import { inside } from "./outline.ts";
import { tileSize } from "./roadMesh.ts";
import { linear, type Colour } from "./shell.ts";
import type { CarRow, StreetProp } from "./streetProps.ts";
import { packLine, unpackLine, type SurroundingsSource } from "./surroundings.ts";
import type { PlantKind } from "./trees.ts";

// What street photos show beside the bus 16 route: the look of single houses,
// fences, large signs, and walls that carry a cut-out of the photo itself.
export const frontStyles = ["old", "grand", "shutter", "louvre", "modern", "flats", "band", "office", "hall", "shed", "blank"] as const;
export type FrontStyle = (typeof frontStyles)[number];
/** Colours are hex numbers without the hash sign. */
export type HouseFront = {
  wall?: string;
  upper?: string; // Above the ground floor, where it differs.
  base?: string;
  roof?: string;
  trim?: string;
  style?: FrontStyle;
  storeys?: number;
  balconies?: boolean;
  trade?: false; // No shop windows, although the survey calls it a place of work.
  shop?: { name?: string; fg: string; bg: string };
};
export const edgeKinds = ["hedge", "wall", "wood", "metal", "mesh", "rail"] as const;
export type EdgeKind = (typeof edgeKinds)[number];
export type RoadBoard = {
  at: Point;
  faces: number; // Compass direction that it looks at, in degrees.
  y: number; // Height of its middle above the ground.
  w: number;
  h: number;
  text: string;
  fg: string;
  bg: string;
  post: boolean;
};
export type FrontsSource = {
  source: string;
  photos: string[]; // Pictures that were read, for the credit.
  houses: [x: number, z: number, look: HouseFront][]; // Decimetres, inside the outline.
  edges: [kind: number, height: number, colour: string, line: number[]][]; // Height in decimetres.
  boards: RoadBoard[];
  trees: [kind: "conifer" | "birch" | "poplar", x: number, z: number][];
  props?: StreetProp[];
  cars?: CarRow[];
  paved?: Strip[]; // Town streets: no grass between the pavement and the houses.
  setts?: Strip[]; // Carriageways of natural stone.
  gone?: Point[]; // Inside houses that the map still has and the street has not.
  plants?: [x: number, z: number, height: number, radius: number][]; // Young trees that the survey is too old for.
  greyCycle?: Strip[]; // Cycle paths of plain asphalt instead of red paving.
};
type Strip = [reach: number, line: number[]];

/** 1 within reach of one of the lines, fading to 0 over the next metres. */
export function alongStrips(strips: Strip[] = [], fade = 3) {
  const size = 40;
  const cells = new Map<string, [Point, Point, number][]>();
  for (const [reach, packed] of strips) {
    const line = unpackLine(packed);
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1]!, line[k]!];
      const cell = (n: number) => Math.floor(n / size);
      const out = reach + fade;
      for (let i = cell(Math.min(a[0], b[0]) - out); i <= cell(Math.max(a[0], b[0]) + out); i++)
        for (let j = cell(Math.min(a[1], b[1]) - out); j <= cell(Math.max(a[1], b[1]) + out); j++) {
          const key = i + ":" + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key)!.push([a, b, reach]);
        }
    }
  }
  return ([x, z]: Point) => {
    let best = 0;
    for (const [a, b, reach] of cells.get(Math.floor(x / size) + ":" + Math.floor(z / size)) ?? []) {
      const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz || 1)));
      best = Math.max(best, 1 - (Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t) - reach) / fade);
    }
    return Math.min(1, best);
  };
}

// A wall in the photo atlas of its tile: left and right end as seen from
// outside, lower and upper end above the floor of the house (all decimetres),
// then its rectangle in pixels.
export type PhotoWall = [x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, u0: number, v0: number, u1: number, v1: number];
export type WallPhotos = { source: string; photos: string[]; walls: Record<string, PhotoWall[]> };
export const facadePath = (i: number, j: number) => `facades/${i}_${j}.jpg`;

export const paint = (hex: string): Colour => linear(parseInt(hex, 16));
const cell = 20;
const slack = 0.2; // Metres that a wall and its photo may lie apart.

export function createFronts(source?: FrontsSource, photos?: WallPhotos) {
  const cells = new Map<string, FrontsSource["houses"]>();
  for (const house of source?.houses ?? []) {
    const key = Math.floor(house[0] / 10 / cell) + ":" + Math.floor(house[1] / 10 / cell);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(house);
  }
  const boards = new Map<string, RoadBoard[]>();
  for (const b of source?.boards ?? []) {
    const key = Math.floor(b.at[0] / tileSize) + ":" + Math.floor(b.at[1] / tileSize);
    if (!boards.has(key)) boards.set(key, []);
    boards.get(key)!.push(b);
  }
  return {
    boards: (i: number, j: number) => boards.get(i + ":" + j) ?? [],
    houseAt(ring: readonly Point[]): HouseFront | undefined {
      if (!cells.size) return;
      const xs = ring.map((p) => p[0]),
        zs = ring.map((p) => p[1]);
      for (let u = Math.floor(Math.min(...xs) / cell); u <= Math.floor(Math.max(...xs) / cell); u++)
        for (let v = Math.floor(Math.min(...zs) / cell); v <= Math.floor(Math.max(...zs) / cell); v++)
          for (const [x, z, look] of cells.get(u + ":" + v) ?? []) if (inside(ring, [x / 10, z / 10])) return look;
    },
    /** The photo of the wall from p to q, or of a longer wall it is part of. */
    photoOf(i: number, j: number, p: Point, q: Point) {
      for (const [x0, z0, x1, z1, y0, y1, u0, v0, u1, v1] of photos?.walls[i + ":" + j] ?? []) {
        const [ax, az, bx, bz] = [x0 / 10, z0 / 10, x1 / 10, z1 / 10];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.5) continue;
        const [ux, uz] = [(bx - ax) / length, (bz - az) / length];
        const [s, t] = [p, q].map(([x, z]) => {
          const along = (x - ax) * ux + (z - az) * uz;
          return Math.abs((x - ax) * -uz + (z - az) * ux) < slack && along > -slack && along < length + slack ? along / length : NaN;
        }) as [number, number];
        // Photos show the outside, where q is on the left.
        if (!(s > t)) continue;
        return { u: [u0 + (u1 - u0) * s, u0 + (u1 - u0) * t] as const, v: [v1, v0] as const, y: [y0 / 10, y1 / 10] as const };
      }
    },
  };
}
export type Fronts = ReturnType<typeof createFronts>;
export type PhotoArea = NonNullable<ReturnType<Fronts["photoOf"]>>;

// Fences and hedges from photos stand in for mapped ones at the same place.
const alongside = (line: Point[], other: Point[], reach: number) =>
  line.every((p) => other.some((b, k) => {
    const a = other[k - 1];
    if (!a) return false;
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz) < reach;
  }));
const halves = (line: Point[]) => line.slice(1).flatMap((b, k): Point[] => [line[k]!, [(line[k]![0] + b[0]) / 2, (line[k]![1] + b[1]) / 2], b]);

export function withFronts(source: SurroundingsSource, fronts?: FrontsSource, wallPhotos?: WallPhotos): SurroundingsSource {
  if (!fronts && !wallPhotos) return source;
  const seen = (fronts?.edges ?? []).map((e) => unpackLine(e[3]));
  const boxes = seen.map((line) => [Math.min(...line.map((p) => p[0])) - 3, Math.max(...line.map((p) => p[0])) + 3, Math.min(...line.map((p) => p[1])) - 3, Math.max(...line.map((p) => p[1])) + 3] as const);
  const kept = source.walls.filter(([, packed]) => {
    const line = unpackLine(packed);
    const [x, z] = line[0]!;
    return !seen.some((other, k) => {
      const [x0, x1, z0, z1] = boxes[k]!;
      return x > x0 && x < x1 && z > z0 && z < z1 && alongside(halves(line), other, 2);
    });
  });
  const gone = fronts?.gone ?? [];
  const buildings = source.buildings.filter((b) => {
    if (!gone.some((p) => Math.hypot(b[5][0]! / 10 - p[0], b[5][1]! / 10 - p[1]) < 80)) return true;
    const ring = unpackLine(b[5]);
    return !gone.some((p) => inside(ring, p));
  });
  return { ...source, buildings, walls: kept, fronts, wallPhotos };
}

// Survey pictures are taken from above and in spring, which makes some kinds
// of tree hard to tell apart.
export function treeCorrection(fronts?: FrontsSource) {
  const found = new Map<string, [PlantKind | "slim", number, number][]>();
  for (const [kind, x, z] of fronts?.trees ?? []) {
    const key = Math.floor(x / 10 / cell) + ":" + Math.floor(z / 10 / cell);
    if (!found.has(key)) found.set(key, []);
    found.get(key)!.push([kind === "conifer" ? "conifer" : "slim", x / 10, z / 10]);
  }
  return (x: number, z: number) => {
    if (!found.size) return;
    for (let u = Math.floor((x - 4) / cell); u <= Math.floor((x + 4) / cell); u++)
      for (let v = Math.floor((z - 4) / cell); v <= Math.floor((z + 4) / cell); v++) for (const [kind, a, b] of found.get(u + ":" + v) ?? []) if (Math.hypot(a - x, b - z) < 4) return kind;
  };
}
export { packLine };
