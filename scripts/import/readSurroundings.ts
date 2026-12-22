import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { buildingKind, buildingLook, landmarkKind, packLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Element, LatLon } from "./osmElements.ts";

const point = (g: LatLon): Point => mapPoint({ lat: g.lat, lng: g.lon });

// Join the open ways of a multipolygon into closed outlines.
function rings(parts: Point[][]) {
  const open = parts.map((p) => [...p]);
  const closed: Point[][] = [];
  const same = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  while (open.length) {
    const ring = open.pop()!;
    while (!same(ring[0]!, ring.at(-1)!)) {
      const i = open.findIndex((p) => same(p[0]!, ring.at(-1)!) || same(p.at(-1)!, ring.at(-1)!));
      if (i < 0) break;
      const [next] = open.splice(i, 1);
      if (!same(next![0]!, ring.at(-1)!)) next!.reverse();
      ring.push(...next!.slice(1));
    }
    if (ring.length > 3 && same(ring[0]!, ring.at(-1)!)) closed.push(ring);
  }
  return closed;
}
export const outlines = (e: Element) =>
  e.geometry
    ? rings([e.geometry.map(point)])
    : rings((e.members ?? []).filter((m) => m.role !== "inner" && m.geometry).map((m) => m.geometry!.map(point)));

export function readSurroundings(elements: Element[], timestamp: string) {
  const source: SurroundingsSource = {
    timestamp,
    buildings: [],
    trees: [],
    rows: [],
    woods: [],
    walls: [],
    landmarks: [],
  };
  const seen = new Set<string>();
  for (const e of [...elements].sort((a, b) => a.id - b.id)) {
    const { tags = {} } = e;
    const name = e.type + e.id;
    if (seen.has(name)) continue;
    seen.add(name);
    const kind = buildingKind(tags);
    if (kind) for (const ring of outlines(e)) source.buildings.push([kind, ...buildingLook(tags), packLine(ring.slice(0, -1))]);
    if (tags.natural === "tree" && e.lat !== undefined) source.trees.push(point(e as LatLon).map((n) => Number(n.toFixed(1))) as Point);
    if (tags.natural === "tree_row" && e.geometry) source.rows.push(packLine(e.geometry.map(point)));
    if (tags.landuse === "forest" || tags.natural === "wood") for (const ring of outlines(e)) source.woods.push(packLine(ring));
    if (/^(wall|hedge|city_wall|retaining_wall)$/.test(tags.barrier ?? "") && e.geometry)
      source.walls.push([tags.barrier === "hedge" ? 1 : tags.barrier === "city_wall" ? 2 : 0, packLine(e.geometry.map(point))]);
    const mark = landmarkKind(tags);
    if (mark) {
      const all = e.lat !== undefined ? [point(e as LatLon)] : (outlines(e)[0] ?? []);
      if (!all.length) continue;
      const p = [0, 1].map((k) => Number((all.reduce((s, q) => s + q[k]!, 0) / all.length).toFixed(1))) as Point;
      source.landmarks.push([mark, tags.brand && tags.brand.length < tags.name!.length ? tags.brand : tags.name!, ...p]);
    }
  }
  return source;
}

// Adds what the first map does not hold yet, so it can run again and again.
export function joinSurroundings(a: SurroundingsSource, b: SurroundingsSource): SurroundingsSource {
  const join = <A>(first: A[], more: A[]) => {
    const known = new Set(first.map((v) => JSON.stringify(v)));
    return [...first, ...more.filter((v) => !known.has(JSON.stringify(v)))];
  };
  return {
    timestamp: a.timestamp > b.timestamp ? a.timestamp : b.timestamp,
    buildings: join(a.buildings, b.buildings),
    trees: join(a.trees, b.trees),
    rows: join(a.rows, b.rows),
    woods: join(a.woods, b.woods),
    walls: join(a.walls, b.walls),
    landmarks: join(a.landmarks, b.landmarks),
  };
}
