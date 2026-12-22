import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import { fromUtm, toUtm } from "#core/algorithms/roads/utm.ts";
import type { Point } from "#core/data/roads.ts";
import { outlineIndex, packModel } from "#core/regensburg/lod2.ts";
import { cross, signedArea, spread } from "#core/regensburg/outline.ts";
import type { Xyz } from "#core/regensburg/shell.ts";
import { buildingKinds, packLine, unpackLine, type BuildingKind, type PackedBuilding } from "#core/regensburg/surroundings.ts";
import type { CityBuilding, CityPart, Position } from "./citygml.ts";

// Hauptbahnhof, Kumpfmuehler Strasse, Augsburger Strasse, B 16, Bad Abbach.
// Local metres, simplified to three metres.
export const route: Point[] = [
  [-2324, 1714], [-2582, 1719], [-2609, 1727], [-2646, 1745], [-2679, 1674], [-2695, 1686], [-2708, 1688], [-2809, 1647], [-2976, 1597], [-3030, 1589],
  [-3045, 1731], [-3045, 1881], [-3049, 1897], [-3114, 1982], [-3178, 2043], [-3200, 2070], [-3265, 2205], [-3373, 2350], [-3398, 2405], [-3444, 2534],
  [-3465, 2635], [-3588, 2898], [-3670, 3014], [-3804, 3123], [-3852, 3168], [-3933, 3259], [-3994, 3342], [-4076, 3412], [-4177, 3475], [-4200, 3497],
  [-4372, 3711], [-4379, 3744], [-4376, 3869], [-4388, 3994], [-4459, 4294], [-4487, 4350], [-4512, 4385], [-4600, 4482], [-4649, 4551], [-4682, 4630],
  [-4706, 4716], [-4715, 4761], [-4720, 4828], [-4685, 4987], [-4648, 5225], [-4649, 5245], [-4658, 5259], [-4650, 5285], [-4654, 5353], [-4687, 5483],
  [-4771, 5729], [-4845, 6134], [-4889, 6306], [-4923, 6424], [-4996, 6620], [-5047, 6734], [-5130, 6896], [-5207, 7008], [-5277, 7088], [-5345, 7150],
  [-5438, 7216], [-5638, 7316], [-5743, 7375], [-5819, 7436], [-5885, 7508], [-5938, 7589], [-5976, 7667], [-6035, 7804], [-6086, 7904], [-6197, 8072],
  [-6242, 8150], [-6267, 8203], [-6302, 8302], [-6331, 8422], [-6352, 8554], [-6355, 8630], [-6349, 8725], [-6326, 8824], [-6223, 9087], [-6200, 9160],
  [-6189, 9214], [-6184, 9296], [-6189, 9358], [-6209, 9410], [-6220, 9422], [-6247, 9431], [-6270, 9428], [-6285, 9417], [-6296, 9392], [-6294, 9371],
  [-6281, 9349], [-6267, 9340], [-6242, 9335], [-6216, 9337], [-6187, 9345], [-6162, 9359], [-6143, 9377], [-6126, 9398], [-6105, 9459], [-6073, 9614],
  [-6056, 9647], [-5986, 9752], [-5987, 9768], [-6045, 9820], [-6093, 9882], [-6132, 9913], [-6132, 9947], [-6217, 9950], [-6209, 10128],
];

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
export function kindOf(code: string, size: number): BuildingKind {
  const [group, value = ""] = code.split("_");
  const n = Number(value);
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
    .filter((m) => close(m.outline, reach + 200))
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
    const official = buildingKinds.indexOf(kindOf(m.part.function, size)) + 1;
    // "building=yes" is a house to the reader of OpenStreetMap, and says less
    // than the official use.
    const kind = known && buildingKinds[known[0] - 1] !== "house" ? known[0] : official;
    const top = Math.max(...m.roofs.flat().map((p) => p[1]));
    const ground = m.shared ? ([Math.round(m.middle[0] * 10), Math.round(m.middle[1] * 10), Math.round(m.lift * 10)] as [number, number, number]) : undefined;
    return [kind, m.part.storeys || known?.[1] || 0, Math.round(top * 10), roofCodes[m.part.roofType] ?? known?.[3] ?? 0, known?.[4] ?? "", packLine(m.outline), packModel(m, "", ground)];
  });
  return { buildings, matched: chosen.filter((f) => f.osm !== undefined).length };
}
