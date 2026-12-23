import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import { fromUtm, toUtm } from "#core/algorithms/roads/utm.ts";
import type { Point } from "#core/data/roads.ts";
import { outlineIndex, packModel } from "#core/regensburg/lod2.ts";
import { cross, signedArea, spread } from "#core/regensburg/outline.ts";
import type { Xyz } from "#core/regensburg/shell.ts";
import { buildingKinds, packLine, unpackLine, type BuildingKind, type PackedBuilding } from "#core/regensburg/surroundings.ts";
import type { CityBuilding, CityPart, Position } from "./citygml.ts";

const toSegment = ([x, z]: Point, a: Point, b: Point) => {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
};
export const toLine = (p: Point, line: Point[]) => Math.min(...line.slice(1).map((b, i) => toSegment(p, line[i]!, b)));

// Names of the two-kilometre tiles, by their south-western corner.
export function tilesAlong(line: Point[], reach: number) {
  const names = new Set<string>();
  line.forEach((b, i) => {
    const a = line[Math.max(0, i - 1)]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 50));
    for (let k = 0; k <= n; k++) {
      const [x, z] = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      const [east, north] = toUtm({ lng: 12.13 + x / 72945, lat: 49.028 - z / 111195 });
      for (const [e, s] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]])
        names.add([east + e! * reach, north + s! * reach].map((v) => Math.floor(v / 2000) * 2).join("_"));
    }
  });
  return [...names].sort().reverse();
}

// The use a building has in the official map (ALKIS), for those that
// OpenStreetMap does not know.
export function kindOf(code: string, size: number, height = 6): BuildingKind | undefined {
  const [group, value = ""] = code.split("_");
  const n = Number(value);
  // Bridges and weirs. The road has its own.
  if (group === "53001" || group === "53009") return;
  if (group === "51009") return n >= 1700 && n < 1800 ? "wall" : "shed";
  // Any place of work, from a garden shed to a factory.
  if (group === "31001" && n === 2000) return size < 70 || (size < 120 && height < 4.5) ? "shed" : height > 10.5 ? "shop" : "industry";
  if (group !== "31001") return /^(51002|51003)$/.test(group ?? "") ? "tower" : "house";
  if (n >= 1000 && n < 2000) return n === 1313 ? "shed" : size > 260 || n === 1020 || n === 1022 ? "flats" : "house";
  if (n >= 2070 && n < 2080) return "public";
  if (n >= 2000 && n < 2100) return "shop";
  if (n === 2130) return "shop";
  if (n === 2723 || (n >= 2460 && n < 2470) || (n >= 2500 && n < 2700)) return size < 160 ? "shed" : "industry";
  if (n >= 2100 && n < 3000) return "industry";
  if (n >= 3040 && n <= 3043) return "church";
  if (n >= 3000 && n < 4000) return "public";
  return "house";
}

export type MeasuredPart = { part: CityPart; outline: Point[]; ground: number; lift: number; middle: Point; shared: boolean; walls: Xyz[][]; roofs: Xyz[][] };

// From survey coordinates to the trainer's metres, with heights above the
// ground of each part.
export function measure({ parts }: CityBuilding): MeasuredPart[] {
  const place = ([east, north]: Position) => mapPoint(fromUtm(east, north));
  const grounds = parts.map((p) => Math.min(...p.surfaces.flatMap((s) => s.rings[0]!.map((c) => c[2]))));
  const lowest = Math.min(...grounds);
  const out = parts.flatMap((part, i): MeasuredPart[] => {
    const ground = grounds[i]!;
    const faces = (kind: "wall" | "roof" | "ground") =>
      part.surfaces
        .filter((s) => s.kind === kind)
        .map((s) => join(s.rings.map((r) => r.map((c): Xyz => [place(c)[0], c[2] - ground, place(c)[1]])), kind !== "wall"));
    const plans = (faces("ground").length ? faces("ground") : faces("roof")).map((f) => f.map(([x, , z]): Point => [x, z]));
    const outline = plans.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0];
    if (!outline || Math.abs(signedArea(outline)) < 3 || !faces("roof").length) return [];
    return [{ part, outline, ground, lift: ground - lowest, middle: [0, 0], shared: parts.length > 1, walls: faces("wall"), roofs: faces("roof") }];
  });
  // Parts of one building stand on one ground, taken under the largest.
  const main = [...out].sort((a, b) => Math.abs(signedArea(b.outline)) - Math.abs(signedArea(a.outline)))[0];
  if (main) for (const m of out) m.middle = spread(main.outline, 1)[0]!;
  return out;
}

// A roof on posts. The survey draws it as a closed block, which would look
// like a house without windows.
export const isCanopy = (code: string) => /^51009_161\d$/.test(code);
export function openWalls({ outline, walls, roofs }: Pick<MeasuredPart, "outline" | "walls" | "roofs">): Xyz[][] {
  const eave = Math.min(...roofs.flat().map((p) => p[1]));
  const edge = 0.35;
  const over = ([x, , z]: Xyz) => Math.max(0, ...walls.flat().filter((p) => Math.hypot(p[0] - x, p[2] - z) < 0.05).map((p) => p[1]));
  const band = walls.map((w) => w.map((p): Xyz => (p[1] < 0.15 ? [p[0], Math.max(0.5, (over(p) || eave) - edge), p[2]] : p)));
  // Small ones hang on a house, and so do those high up.
  const size = Math.abs(signedArea(outline));
  if (size < 12 || (eave > 7 && size < 60)) return band;
  const [middle] = spread(outline, 1);
  const posts: Point[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 6));
    for (let k = 0; k < steps; k++) {
      const p: Point = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
      const away = Math.hypot(middle![0] - p[0], middle![1] - p[1]) || 1;
      const at = p.map((v, n) => Math.round((v + ((middle![n]! - v) / away) * 0.5) * 10) / 10) as Point;
      if (posts.every((q) => Math.hypot(q[0] - at[0], q[1] - at[1]) > 2.4)) posts.push(at);
    }
  });
  const top = Math.max(0.6, eave - 0.1);
  return [
    ...band,
    ...posts.flatMap(([x, z]) => {
      const corners: Point[] = [[x, z], [x, z + 0.2], [x + 0.2, z + 0.2], [x + 0.2, z]];
      return corners.map(([ax, az], i): Xyz[] => {
        const [bx, bz] = corners[(i + 1) % 4]!;
        return [[ax, 0, az], [bx, 0, bz], [bx, top, bz], [ax, top, az]];
      });
    }),
  ];
}

// Cuts a polygon open towards its holes, so that one ring describes it. The
// cut is as short as possible and crosses no side.
export function join(rings: Xyz[][], flat = true): Xyz[] {
  const plan = ([x, , z]: Xyz): Point => [x, z];
  let outer = rings[0]!;
  // A window left open in a wall is not worth a hole.
  if (!flat) return outer;
  const area = signedArea(outer.map(plan));
  for (const given of rings.slice(1)) {
    const hole = signedArea(given.map(plan)) > 0 === area > 0 ? [...given].reverse() : given;
    const sides = [outer, ...rings.slice(1)].flatMap((r) => r.map((p, i): [Point, Point] => [plan(p), plan(r[(i + 1) % r.length]!)]));
    const pairs = outer.flatMap((p, i) => hole.map((q, j) => ({ i, j, gap: Math.hypot(p[0] - q[0], p[2] - q[2]) }))).sort((a, b) => a.gap - b.gap);
    const open = pairs.find(({ i, j }) => {
      const [p, q] = [plan(outer[i]!), plan(hole[j]!)];
      return !sides.some(([a, b]) => cross(p, q, a) * cross(p, q, b) < -1e-9 && cross(a, b, p) * cross(a, b, q) < -1e-9);
    });
    if (!open) continue;
    const { i, j } = open;
    outer = [...outer.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...outer.slice(i)];
  }
  return outer;
}

const roofCodes: Record<string, number> = { 1000: 1, 2100: 5, 2200: 5, 3100: 2, 3200: 3, 3300: 2, 3400: 2, 3500: 4, 3600: 4 };

// Everything near the route, and the rest of any mapped building that would
// otherwise be shown half measured and half guessed.
export function selectBuildings(all: MeasuredPart[], osm: PackedBuilding[], line: Point[], reach: number): { buildings: PackedBuilding[]; matched: number } {
  const [xs, zs] = [line.map((p) => p[0]), line.map((p) => p[1])];
  const box = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const;
  const close = (ring: Point[], room: number) => ring.some(([x, z]) => x > box[0] - room && x < box[1] + room && z > box[2] - room && z < box[3] + room && toLine([x, z], line) <= room);
  const mapped = osm.filter((b) => b[5].length > 5 && close([[b[5][0]! / 10, b[5][1]! / 10]], reach + 250));
  const { at } = outlineIndex(mapped.map((b) => unpackLine(b[5])));
  const found = all
    .filter((m) => kindOf(m.part.function, 0) && close(m.outline, reach + 200))
    .map((m) => {
      const points = spread(m.outline);
      const votes = new Map<number, number>();
      for (const p of points) for (const k of at(p)) votes.set(k, (votes.get(k) ?? 0) + 1);
      const [best] = [...votes].sort((a, b) => b[1] - a[1]);
      return { m, osm: best && best[1] >= points.length * 0.3 ? best[0] : undefined, near: close(m.outline, reach) };
    });
  const touched = new Set(found.filter((f) => f.near).map((f) => f.osm));
  touched.delete(undefined);
  const chosen = found.filter((f) => f.near || (f.osm !== undefined && touched.has(f.osm)));
  const buildings = chosen.map(({ m, osm: k }): PackedBuilding => {
    const known = k === undefined ? undefined : mapped[k]!;
    const size = Math.abs(signedArea(m.outline));
    const top = Math.max(...m.roofs.flat().map((p) => p[1]));
    const use = kindOf(m.part.function, size, top)!;
    const official = buildingKinds.indexOf(use) + 1;
    // "building=yes" is a house to the reader of OpenStreetMap, and says less
    // than the official use.
    const kind = known && buildingKinds[known[0] - 1] !== "house" && use !== "wall" && !isCanopy(m.part.function) ? known[0] : official;
    const ground = m.shared ? ([Math.round(m.middle[0] * 10), Math.round(m.middle[1] * 10), Math.round(m.lift * 10)] as [number, number, number]) : undefined;
    return [kind, m.part.storeys || known?.[1] || 0, Math.round(top * 10), roofCodes[m.part.roofType] ?? known?.[3] ?? 0, known?.[4] ?? "", packLine(m.outline), packModel(isCanopy(m.part.function) ? { ...m, walls: openWalls(m) } : m, "", ground)];
  });
  return { buildings, matched: chosen.filter((f) => f.osm !== undefined).length };
}
