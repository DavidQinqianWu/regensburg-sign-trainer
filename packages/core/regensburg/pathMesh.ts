import { bearing, clamp, distance, move } from "../algorithms/roads/geometry.ts";
import type { Point, SeparatePath } from "../data/roads.ts";
import { tileSize, type TileMesh, type Xyz } from "./roadMesh.ts";

type Piece = { path: SeparatePath; a: Point; b: Point; yaw: number; length: number; before: number; after: number };
const cellSize = 16;
const key = (i: number, j: number) => i + ":" + j;

// Foot and cycle paths with a line of their own, found by place and by tile.
export function createPathIndex(paths: SeparatePath[]) {
  const cells = new Map<string, Piece[]>();
  const tiles = new Map<string, Set<Piece>>();
  for (const path of paths) {
    const yaws = path.points.slice(1).map((p, i) => bearing(path.points[i]!, p));
    yaws.forEach((yaw, i) => {
      const [a, b] = [path.points[i]!, path.points[i + 1]!];
      const piece: Piece = { path, a, b, yaw, length: distance(a, b), before: yaws[i - 1] ?? yaw, after: yaws[i + 1] ?? yaw };
      const reach = 10;
      const range = (k: 0 | 1, size: number, by: number) => [Math.floor((Math.min(a[k], b[k]) - by) / size), Math.floor((Math.max(a[k], b[k]) + by) / size)] as const;
      const [u0, u1] = range(0, cellSize, reach),
        [v0, v1] = range(1, cellSize, reach);
      for (let u = u0; u <= u1; u++)
        for (let v = v0; v <= v1; v++) {
          const k = key(u, v);
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k)!.push(piece);
        }
      const [i0, i1] = range(0, tileSize, 0),
        [j0, j1] = range(1, tileSize, 0);
      for (let u = i0; u <= i1; u++)
        for (let v = j0; v <= j1; v++) {
          const k = key(u, v);
          if (!tiles.has(k)) tiles.set(k, new Set());
          tiles.get(k)!.add(piece);
        }
    });
  }
  const near = ([x, z]: Point) => cells.get(key(Math.floor(x / cellSize), Math.floor(z / cellSize))) ?? [];
  return {
    near,
    tile: (i: number, j: number) => [...(tiles.get(key(i, j)) ?? [])],
    /** A path for cyclists leads over the road here. */
    cycleCrossing: ([x, z]: Point) =>
      near([x, z]).some(({ path, a, yaw, length }) => {
        if (path.kind === "sidewalk") return false;
        const along = clamp((x - a[0]) * Math.sin(yaw) - (z - a[1]) * Math.cos(yaw), 0, length);
        return distance(move(a, yaw, along), [x, z]) < 1.5;
      }),
  };
}

type Site = {
  inside: (x: number, z: number) => boolean;
  ground: (x: number, z: number) => number;
  /** Nearest carriageway at about this height, and the gap to its edge. */
  road: (x: number, z: number, about: number) => { gap: number; y: number } | undefined;
  asphalt: (x: number, z: number, y: number, margin: number) => boolean;
  signalled: (p: Point) => boolean;
};

export function drawPaths(pieces: Piece[], layers: TileMesh["layers"], site: Site) {
  // Level with the kerb beside a street, on the terrain further away.
  function height([x, z]: Point) {
    const ground = site.ground(x, z) + 0.07;
    const road = site.road(x, z, ground);
    if (!road) return ground;
    const t = clamp((road.gap - 5) / 7, 0, 1);
    const level = road.y + 0.14;
    return Math.max(ground, level + (ground - level) * t * t * (3 - 2 * t));
  }
  const quad = (out: number[], a: Xyz, b: Xyz, c: Xyz, d: Xyz) => out.push(...a, ...b, ...c, ...c, ...d, ...a);

  for (const { path, a, b, yaw, length, before, after } of pieces) {
    const half = path.width / 2;
    // Mitre both ends so that bends have no gaps.
    const mitre = (other: number) => clamp(Math.tan(Math.atan2(Math.sin(other - yaw), Math.cos(other - yaw)) / 2), -0.8, 0.8);
    const [m0, m1] = [-mitre(before), -mitre(after)];
    const at = (along: number, right: number): Point => {
      const lean = right * (-m0 * Math.max(0, 1 - along / length) + m1 * Math.max(0, along / length));
      return move(a, yaw, along + lean, right);
    };
    const close = site.road(...a, site.ground(...a)),
      closeB = site.road(...b, site.ground(...b));
    const fine = Math.min(close?.gap ?? Infinity, closeB?.gap ?? Infinity) < half + 3 + length;
    const steps = Math.max(1, Math.ceil(length / (fine ? 1 : 4)));
    const cycling = path.kind !== "sidewalk";
    const bands: [number, number, keyof TileMesh["layers"]][] = path.split
      ? path.split > 0
        ? [[-half, half * 0.06, "paving"], [half * 0.06, half, "cycle"]]
        : [[-half, -half * 0.06, "cycle"], [-half * 0.06, half, "paving"]]
      : [[-half, half, path.loose ? "gravel" : path.kind === "cycleway" ? "cycle" : "paving"]];
    if (path.loose) for (const band of bands) band[2] = "gravel";
    for (let k = 0; k < steps; k++) {
      const [s, e] = [(length * k) / steps, (length * (k + 1)) / steps];
      const mid = at((s + e) / 2, 0);
      if (!site.inside(...mid)) continue;
      const about = site.road(...mid, site.ground(...mid));
      const y = about?.y ?? height(mid);
      const covered = [-half * 0.9, 0, half * 0.9].map((o) => {
        const [x, z] = at((s + e) / 2, o);
        return about !== undefined && about.gap < half + 5 && site.asphalt(x, z, y, 0.1);
      });
      if (covered[1]) {
        // Broad dashes mark where a cycle path crosses the carriageway.
        if (!cycling || !(path.marked || site.signalled(mid)) || Math.floor((s + 0.001) / 1) % 2) continue;
        for (const o of [-half, half]) {
          const p = [at(s, o - 0.12), at(s, o + 0.12), at(e, o + 0.12), at(e, o - 0.12)];
          const c = p.map((q): Xyz => [q[0], (site.road(...q, y)?.y ?? y) + 0.012, q[1]]);
          quad(layers.paint, c[0]!, c[1]!, c[2]!, c[3]!);
        }
        continue;
      }
      const point = (along: number, right: number, down = 0): Xyz => {
        const p = at(along, right);
        return [p[0], height(p) - down, p[1]];
      };
      for (const [l, r, layer] of bands) {
        if (covered[0] && l < 0 && r <= half * 0.1) continue;
        if (covered[2] && r > 0 && l >= -half * 0.1) continue;
        quad(layers[layer], point(s, l), point(s, r), point(e, r), point(e, l));
      }
      // Grass falls away from both edges, so the path never floats.
      for (const [side, hidden] of [[-1, covered[0]], [1, covered[2]]] as const) {
        const [x, z] = at((s + e) / 2, side * (half + 0.7));
        if (hidden || site.asphalt(x, z, y, 0.3)) continue;
        const foot = (along: number): Xyz => {
          const p = at(along, side * (half + 0.8));
          return [p[0], point(along, side * half)[1] - 0.6, p[1]];
        };
        quad(layers.verge, point(s, side * half), foot(s), foot(e), point(e, side * half));
      }
    }
  }
}
