import {
  roadWidth,
  lanesFor,
  segmentWidth,
  type LaneProfile,
} from "./lanes.ts";
import type { RoutingData } from "./routing.ts";
import type { Question } from "./types.ts";
export type Point = [number, number];
export type Road = {
  id: number;
  kind?: string;
  nodeIds?: number[];
  roundabout?: boolean;
  /** Background vehicles may enter the practice network along this road. */
  trafficSource?: boolean;
  layer?: number;
  tunnel?: boolean;
  bridge?: boolean;
  name: string;
  lanes: number;
  forward: number;
  profile?: LaneProfile;
  rules?: Record<string, string>;
  /** Authored 267 sign facing traffic entering the exit of a one-way street. */
  noEntryIndex?: number;
  crossings?: { node: number; index: number; zebra: boolean }[];
  marked: boolean;
  points: Point[];
  turn?: string[];
  back?: string[];
  controls?: {
    index: number;
    reverse: boolean;
    stop: boolean;
    yield?: boolean;
    node?: number;
  }[];
};
export type MapData = {
  roads: Road[];
  heights: number[][];
  heightSpacing?: number;
  origin?: Point;
  routing?: RoutingData;
  paths?: {
    id: number;
    points: Point[];
    kind: "cycleway" | "sidewalk" | "shared";
    width: number;
  }[];
};
export { defaultLaneWidth as width } from "./lanes.ts";
export const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
export const delta = (a: number, b: number) =>
  Math.atan2(Math.sin(a - b), Math.cos(a - b));
export const bearing = (a: Point, b: Point) =>
  Math.atan2(b[0] - a[0], a[1] - b[1]);
export const distance = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
export function move(
  [x, z]: Point,
  yaw: number,
  forward: number,
  right = 0,
): Point {
  return [
    x + Math.sin(yaw) * forward + Math.cos(yaw) * right,
    z - Math.cos(yaw) * forward + Math.sin(yaw) * right,
  ];
}
export function local(p: Point, origin: Point, yaw: number) {
  const x = p[0] - origin[0],
    z = p[1] - origin[1];
  return {
    ahead: x * Math.sin(yaw) - z * Math.cos(yaw),
    right: x * Math.cos(yaw) + z * Math.sin(yaw),
  };
}
export function mapPoint(q: Pick<Question, "lat" | "lng">): Point {
  return [(q.lng - 12.13) * 72945, (49.028 - q.lat) * 111195];
}
export function roadNetwork(data: MapData) {
  const { roads, heights } = data;
  // Terrarium zoom 13, sample centres relative to (49.028 N, 12.13 E).
  const spacing = data.heightSpacing ?? 12.51573;
  function height([x, z]: Point) {
    const u = clamp(
        (data.origin?.[0] ?? 111.87156) + x / spacing,
        0,
        heights[0]!.length - 1.01,
      ),
      v = clamp(
        (data.origin?.[1] ?? 75.1796) + z / spacing,
        0,
        heights.length - 1.01,
      );
    const i = Math.floor(u),
      j = Math.floor(v);
    function row(k: number) {
      return heights[k]![i]! * (1 - u + i) + heights[k]![i + 1]! * (u - i);
    }
    return row(j) * (1 - v + j) + row(j + 1) * (v - j) - 330;
  }
  // Rise per metre, sampled along the travel direction. Terrain is shared
  // with the road mesh. There are no surveyed deck or tunnel heights.
  function grade(p: Point, yaw: number) {
    return (height(move(p, yaw, 2)) - height(move(p, yaw, -2))) / 4;
  }
  const segments = roads.flatMap((road) =>
    road.points.slice(1).map((b, i) => {
      const a = road.points[i]!;
      return { road, a, b, i, yaw: bearing(a, b), length: distance(a, b) };
    }),
  );
  type Segment = (typeof segments)[number];
  const grid = new Map<number, Segment[]>();
  const cell = (n: number) => Math.floor(n / 100);
  for (const s of segments) {
    for (
      let i = cell(Math.min(s.a[0], s.b[0]) - 30);
      i <= cell(Math.max(s.a[0], s.b[0]) + 30);
      i++
    )
      for (
        let j = cell(Math.min(s.a[1], s.b[1]) - 30);
        j <= cell(Math.max(s.a[1], s.b[1]) + 30);
        j++
      ) {
        const key = i * 10000 + j;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key)!.push(s);
      }
  }
  function nearby([x, z]: Point) {
    return grid.get(cell(x) * 10000 + cell(z)) ?? [];
  }
  // Only a shared OSM node creates an interchange. Crossing geometry alone
  // (notably a bridge over a motorway) does not connect two ways.
  function nearest(p: Point, from?: Road, yaw?: number) {
    let way: Road | undefined;
    let best = Infinity;
    let gap = Infinity,
      street = "";
    for (const s of nearby(p)) {
      if (
        Math.abs(p[0] - s.a[0]) > s.length + 20 ||
        Math.abs(p[1] - s.a[1]) > s.length + 20
      )
        continue;
      if (from && s.road !== from && from.nodeIds && s.road.nodeIds) {
        const ids = s.road.nodeIds;
        if (
          !from.nodeIds.some(
            (node, i) =>
              distance(from.points[i]!, p) < 18 && ids.includes(node),
          )
        )
          continue;
      }
      const { right, ahead } = local(p, s.a, s.yaw);
      const d =
        Math.hypot(right, ahead - clamp(ahead, 0, s.length)) -
        segmentWidth(s.road, s.i, ahead / (s.length || 1)) / 2;
      // In an intersection, the wider street can be closest even when the
      // car is driving straight across it. Prefer a matching travel direction
      // on shared pavement. Keep the actual clearance for off-road checks.
      const margin = s.road.roundabout ? 0.3 : 0;
      const aligned =
        yaw !== undefined &&
        d <= 0.45 &&
        ahead >= -margin &&
        ahead <= s.length + margin &&
        Math.abs(Math.cos(yaw - s.yaw)) >= 0.7;
      const score = d - (aligned ? 6 : 0);
      if (score < best) {
        best = score;
        gap = d;
        street = s.road.name;
        way = s.road;
      }
    }
    return { gap, street, way };
  }
  const controls = roads.flatMap((road) =>
    (road.controls ?? []).map(
      ({ index, reverse, stop, yield: giveWay, node }) => {
        const point = road.points[index]!;
        const start = road.points[index + (reverse ? 1 : -1)];
        const yaw = start
          ? bearing(start, point)
          : bearing(point, road.points[index + (reverse ? -1 : 1)]!);
        const lanes = lanesFor(road, reverse).length;
        return {
          road,
          point,
          yaw,
          stop,
          giveWay,
          node,
          lanes,
          turn: reverse ? road.back : road.turn,
          edge: roadWidth(road) / 2,
        };
      },
    ),
  );
  const seenCrossings = new Set<number>();
  const crossings = roads.flatMap((road) =>
    (road.crossings ?? []).flatMap(({ index, node, zebra }) => {
      if (seenCrossings.has(node)) return [];
      seenCrossings.add(node);
      const point = road.points[index]!;
      const yaw = bearing(
        road.points[index - 1] ?? point,
        road.points[index + 1] ?? point,
      );
      return [{ node, road, point, yaw, zebra }];
    }),
  );
  const degree = new Map<number | string, { point: Point; n: number }>();
  for (const { a, b, i, road } of segments)
    for (const [p, index] of [
      [a, i],
      [b, i + 1],
    ] as const) {
      const key = road.nodeIds?.[index] ?? String(p);
      const entry = degree.get(key) ?? { point: p, n: 0 };
      entry.n++;
      degree.set(key, entry);
    }
  const junctions = [...degree.values()]
    .filter((e) => e.n > 2)
    .map((e) => e.point);
  return {
    height,
    grade,
    roads,
    restrictions: data.routing?.restrictions ?? [],
    segments,
    nearest,
    nearby,
    controls,
    junctions,
    crossings,
    paths: data.paths ?? [],
  };
}
export type Network = ReturnType<typeof roadNetwork>;
export type Control = Network["controls"][number];
