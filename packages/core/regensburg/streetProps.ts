import type { Point } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import type { FrontsSource } from "./fronts.ts";
import { hash } from "./greenery.ts";
import { inside } from "./outline.ts";
import { tileSize } from "./roadMesh.ts";
import type { Strip } from "./surface.ts";
import { unpackLine, type PackedBuilding } from "./surroundings.ts";

// Small things that make a street familiar and that no map lists: bus
// shelters, flags, parked cars. All of them were seen in street photos.
export const propKinds = ["shelter", "flag", "maypole", "mast", "lamp", "column", "fountain", "parasol", "canopy", "gantry", "cupola", "tower"] as const;
export type PropKind = (typeof propKinds)[number];
export type StreetProp = {
  kind: PropKind;
  at: Point;
  faces: number; // Compass direction of its front, in degrees.
  h: number; // Of a cupola: where it begins, on top of its tower.
  colour?: string;
  w?: number; // Across the front, for canopies and gantries.
  d?: number;
};
/** Cars parked in a row along the line, or beside each other on it. */
export type CarRow = [across: 0 | 1, line: number[]];
export type ParkedCar = { p: Point; y: number; yaw: number; tone: number };

const length = 5.5; // A car with the gap to the next one.
const width = 2.6;

export function createPropPlan(map: Regensburg, source: FrontsSource, buildings: PackedBuilding[] = []) {
  const { surface, mesher, net } = map;
  const byTile = <A>(items: A[], at: (item: A) => Point) => {
    const out = new Map<string, A[]>();
    for (const item of items) {
      const [x, z] = at(item);
      const key = Math.floor(x / tileSize) + ":" + Math.floor(z / tileSize);
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push(item);
    }
    return out;
  };
  const beside = (s: Strip, [x, z]: Point) => ({ along: (x - s.x) * s.ux + (z - s.z) * s.uz, off: (x - s.x) * -s.uz + (z - s.z) * s.ux });
  // How far a point stands on the asphalt of the nearest road, if it does.
  const onRoad = (p: Point, slack: number, but?: Strip["road"]) =>
    surface.near(...p).some((s) => {
      if (s.road.tunnel || s.road === but) return false;
      const { along, off } = beside(s, p);
      return along > -slack && along < s.length + slack && Math.abs(off) < s.half + slack;
    });
  const outlines = new Map<string, Point[][]>();
  for (const b of buildings) {
    const [x, z] = [b[5][0]! / 10, b[5][1]! / 10];
    const key = Math.floor(x / tileSize) + ":" + Math.floor(z / tileSize);
    if (!outlines.has(key)) outlines.set(key, []);
    outlines.get(key)!.push(unpackLine(b[5]));
  }
  const built = (p: Point) => {
    const [i, j] = [Math.floor(p[0] / tileSize), Math.floor(p[1] / tileSize)];
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (outlines.get(a + ":" + b)?.some((ring) => inside(ring, p))) return true;
    return false;
  };

  function park([across, packed]: CarRow): ParkedCar[] {
    const line = unpackLine(packed);
    const out: ParkedCar[] = [];
    const step = across ? width : length;
    let left = step / 2;
    for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1]!, line[k]!];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u: Point = [(b[0] - a[0]) / (d || 1), (b[1] - a[1]) / (d || 1)];
      for (; left < d; left += step) {
        let p: Point = [a[0] + u[0] * left, a[1] + u[1] * left];
        // Some gaps, always at the same places.
        if (hash(...p, 21) < 0.14) continue;
        let yaw = Math.atan2(u[0], -u[1]) + (across ? Math.PI / 2 : 0);
        let own: Strip["road"] | undefined;
        if (!across) {
          // Right beside the lanes, which are drawn a little wider than real.
          let best: { s: Strip; along: number; off: number } | undefined;
          for (const s of surface.near(...p)) {
            const q = beside(s, p);
            if (s.road.tunnel || q.along < -1 || q.along > s.length + 1 || Math.abs(q.off) > s.half + 7 || Math.abs(s.ux * u[0] + s.uz * u[1]) < 0.8) continue;
            if (!best || Math.abs(q.off) - s.half < Math.abs(best.off) - best.s.half) best = { s, ...q };
          }
          if (best) {
            const { s, along, off } = best;
            const to = (Math.sign(off) || 1) * (s.half + 1.02);
            p = [s.x + s.ux * along - s.uz * to, s.z + s.uz * along + s.ux * to];
            // On the right they stand in the direction of travel.
            yaw = Math.atan2(s.ux, -s.uz) + (off > 0 ? 0 : Math.PI);
            own = s.road;
          }
        }
        const nose: Point = [Math.sin(yaw), -Math.cos(yaw)];
        const body = [-2.1, 0, 2.1].map((t): Point => [p[0] + nose[0] * t, p[1] + nose[1] * t]);
        if (body.some((q) => onRoad(q, 0.95, own) || built(q)) || (own && surface.near(...p).some((s) => s.road === own && Math.abs(beside(s, p).off) < s.half + 0.8 && beside(s, p).along > 0 && beside(s, p).along < s.length))) continue;
        out.push({ p, y: own ? net.height(p, own) + 0.02 : mesher.groundAt(...p).y, yaw: yaw + (hash(...p, 23) - 0.5) * 0.05, tone: hash(...p, 22) });
      }
      left -= d;
    }
    return out;
  }
  // Seen from a kilometre away, so it belongs to no tile.
  const towers = (source.props ?? []).filter((q) => q.kind === "tower").map((q) => ({ ...q, y: mesher.groundAt(...q.at).y }));
  const props = byTile((source.props ?? []).filter((q) => q.kind !== "tower"), (q) => q.at),
    cars = byTile((source.cars ?? []).flatMap(park), (c) => c.p);
  return {
    towers,
    cars: (i: number, j: number) => cars.get(i + ":" + j) ?? [],
    props: (i: number, j: number) =>
      (props.get(i + ":" + j) ?? []).flatMap((q) => {
        // Nothing with a foot stands on the road.
        let p: Point | undefined = q.kind === "gantry" || q.kind === "canopy" || !onRoad(q.at, 0.5) ? q.at : undefined;
        for (let away = 0.5; away <= 5 && !p; away += 0.5)
          for (let k = 0; k < 12 && !p; k++) {
            const c: Point = [q.at[0] + Math.cos((k * Math.PI) / 6) * away, q.at[1] + Math.sin((k * Math.PI) / 6) * away];
            if (!onRoad(c, 0.5)) p = c;
          }
        return p ? [{ ...q, at: p, y: mesher.footing(...p) }] : [];
      }),
  };
}
export type PropPlan = ReturnType<typeof createPropPlan>;
export type PlacedProp = ReturnType<PropPlan["props"]>[number];
