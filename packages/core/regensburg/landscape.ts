import type { Point } from "../data/roads.ts";
import { packLine, unpackLine, type SurroundingsSource } from "./surroundings.ts";

// What OpenStreetMap maps beside the road from the main station to Bad
// Abbach: signposts, town names, barriers, power lines, masts, railway and
// land use. Only ways, nodes and outlines are stored. Every position beside a
// road is worked out when the map opens, because road widths are estimates
// that may change.
export const areaKinds = ["field", "meadow", "lawn", "orchard", "forest", "scrub", "tarmac", "yard", "cemetery", "garden", "pitch", "gravel", "soil", "water", "solar"] as const;
export type AreaKind = (typeof areaKinds)[number];
export const lineKinds = ["fence", "timber", "screen", "rail", "stream", "gantry", "portal"] as const;
export type LineKind = (typeof lineKinds)[number];
export const pointKinds = ["tower", "pole", "catenary", "lamp", "antenna", "lattice", "landmark", "advert", "column", "billboard", "cross", "flag"] as const;
export type PointKind = (typeof pointKinds)[number];

/** One panel of a signpost: places with their road numbers. */
export type Panel = {
  to: string[];
  refs: string[];
  /** Places on a white field: destinations within the town. */
  local?: number[];
  /** Neighbouring lanes that share this panel, on a sign with lanes. */
  lanes?: number;
};
export type Direction = {
  /** The way that leads there. The sign stands before it begins. */
  way: number;
  reverse?: true;
  panels: Panel[];
  /** The text applies to the lanes of the way itself. */
  overhead?: true;
  /** Nobody mapped this sign. The place is the first town the exit reaches. */
  inferred?: true;
};
/** A town limit. The yaw points into the town, where that is clear. */
export type Town = { node: number; name: string; yaw?: number };
export type LandscapeSource = {
  timestamp: string;
  directions: Direction[];
  towns: Town[];
  lines: [kind: number, height: number, line: number[]][]; // Decimetres, 0 unknown.
  points: [kind: number, x: number, z: number, height: number][];
  /** Power lines: the towers or poles in order. */
  wires: [kind: number, line: number[]][];
  areas: [kind: number, ring: number[]][];
  roofs: [height: number, ring: number[]][];
};

type Ring = { kind: AreaKind; ring: Point[]; box: [number, number, number, number]; size: number; id: number };
const cell = 80;

export const contains = (ring: Point[], x: number, z: number) => {
  let inside = false;
  for (let k = 0, l = ring.length - 1; k < ring.length; l = k++) {
    const [a, b] = [ring[l]!, ring[k]!];
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
};

// The use of the land at a point. Outlines overlap, and the smallest one says
// most: a car park within a shopping area within a town.
export function createLandUse(source: LandscapeSource) {
  const cells = new Map<string, Ring[]>();
  source.areas.forEach(([code, packed], id) => {
    const ring = unpackLine(packed);
    const xs = ring.map((p) => p[0]),
      zs = ring.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as Ring["box"];
    let size = 0;
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length]!;
      size += p[0] * q[1] - q[0] * p[1];
    });
    const item: Ring = { kind: areaKinds[code]!, ring, box, size: Math.abs(size / 2), id };
    for (let i = Math.floor(box[0] / cell); i <= Math.floor(box[2] / cell); i++)
      for (let j = Math.floor(box[1] / cell); j <= Math.floor(box[3] / cell); j++) {
        const key = i + ":" + j;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key)!.push(item);
      }
  });
  for (const list of cells.values()) list.sort((a, b) => a.size - b.size);
  return ([x, z]: Point): Ring | undefined =>
    cells
      .get(Math.floor(x / cell) + ":" + Math.floor(z / cell))
      ?.find(({ ring, box }) => x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3] && contains(ring, x, z));
}
export type LandUse = ReturnType<typeof createLandUse>;

// Canopies and tall barriers are drawn here with their real shape. Take them
// out of the houses and garden walls, so that nothing is drawn twice.
export function withoutLandscape(source: SurroundingsSource, landscape: LandscapeSource): SurroundingsSource {
  const known = new Set([...landscape.roofs.map(([, ring]) => ring.join()), ...landscape.lines.map(([, , line]) => line.join())]);
  return {
    ...source,
    buildings: source.buildings.filter((b) => !known.has(b[5].join())),
    walls: source.walls.filter(([, line]) => !known.has(line.join())),
  };
}
export { packLine, unpackLine };
