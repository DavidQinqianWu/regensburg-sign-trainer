import { citySpeedLimits } from "./citySpeed.ts";
import { buildJunctions, type Junction, type Movement } from "./junctions.ts";
import { buildRouting, type DirectedEdge } from "./routing.ts";
import { bearing, clamp, distance, local } from "./geometry.ts";
import type { Point, MapData } from "../../data/roads.ts";
import type { Traffic } from "../../data/traffic.ts";

export const pilots = [
  { title: "居民区", way: 5098134, segment: 1, at: 31, reverse: true },
  { title: "主干道", way: 253066923, segment: 0, at: 45, reverse: false },
  { title: "环岛", way: 40544711, segment: 0, at: 7, reverse: false },
  { title: "高速汇入", way: 16956896, segment: 6, at: 3, reverse: false },
  { title: "高速驶离", way: 365968092, segment: 1, at: 13, reverse: false },
];

export const shapes: Record<Junction["kind"], string> = {
  t: "丁字路口",
  cross: "十字路口",
  multi: "多岔路口",
  split: "分隔式路口",
  roundabout: "环岛",
  mini: "小型环岛",
  "motorway-entry": "高速汇入点",
  "motorway-exit": "高速出口",
  unknown: "路口待核实",
};
const actions: Record<Movement, string> = {
  "ring-entry": "驶入环岛",
  "ring-stay": "沿环岛",
  "ring-exit": "驶出环岛",
  "motorway-entry": "汇入",
  "motorway-exit": "驶离",
  bend: "顺弯",
  straight: "直行",
  left: "左转",
  right: "右转",
  unknown: "待核实",
};

export function describeExit(edge: DirectedEdge) {
  return (
    edge.road.name ||
    (edge.road.kind === "motorway_link" ? "高速匝道" : "连接道路")
  );
}

type LimitAt = (edge: DirectedEdge, p: Point) => number | null;
export function approachMap(
  city: MapData,
  traffic: Traffic,
  limits?: LimitAt,
) {
  if (!city.routing) throw Error("Re-export the city with routing data");
  const graph = buildRouting(city.roads, city.routing);
  const junctions = buildJunctions(graph, traffic.observations);
  const unresolved = new Set(
    graph.unsupported.flatMap((x) =>
      x.kind === "way" ? [x.id] : (x.wayIds ?? []),
    ),
  );

  function branches(j: Junction) {
    const ring = j.ring;
    if (ring?.closed && !j.incoming.road.roundabout) {
      // Walk from this entrance. The return arm comes last.
      const offset = ring.nodes.indexOf(j.node) + 1;
      const order = (edge: DirectedEdge) =>
        (ring.nodes.indexOf(edge.from) - offset + ring.nodes.length) %
        ring.nodes.length;
      return [...ring.exits]
        .sort((a, b) => order(a) - order(b))
        .map((edge, i) => ({ edge, label: "出口 " + (i + 1) }));
    }
    return j.exits.map((edge) => ({
      edge,
      label: actions[junctions.movement(j.incoming, edge)],
    }));
  }
  // Cache the downstream path per directed edge. A junction on a looping
  // ramp can be close in a straight line and still be far away by road.
  function preview(edge: DirectedEdge) {
    const junction = junctions.at(edge.road.id, edge.i, edge.reverse);
    if (!junction) return;
    const start = edge.road.points[edge.i + Number(edge.reverse)]!;
    const path: Point[] = [];
    let length = 0;
    for (
      let e: DirectedEdge | undefined = edge;
      e;
      e = graph.successors(e)[0]
    ) {
      const end = e.road.points[e.i + Number(!e.reverse)]!;
      length += distance(path.at(-1) ?? start, end);
      path.push(end);
      if (e === junction.incoming) break;
    }
    const first = path[0]!;
    const yaw = bearing(start, first);
    const firstLength = distance(start, first);
    return {
      junction,
      path,
      remaining: (p: Point) =>
        length - clamp(local(p, start, yaw).ahead, 0, firstLength),
    };
  }
  const limitAt: LimitAt | undefined = limits ? limits : city.roads.some((r) => r.trafficSource)
    ? citySpeedLimits(city, traffic)
    : undefined;
  return {
    roads: city.roads,
    graph,
    junctions,
    branches,
    unresolved,
    preview,
    limitAt,
    // Set on real maps. Directed edges that only lead to a dead end or to
    // the border of the map, which through traffic avoids.
    deadEnds: undefined as Set<DirectedEdge> | undefined,
  };
}

export function findDeadEnds(graph: ReturnType<typeof buildRouting>) {
  const dead = new Set<DirectedEdge>();
  const before = new Map<DirectedEdge, DirectedEdge[]>();
  const open = new Map<DirectedEdge, number>();
  let queue: DirectedEdge[] = [];
  for (const edge of graph.edges) {
    const next = graph.successors(edge);
    open.set(edge, next.length);
    if (!next.length) queue.push(edge);
    for (const n of next) {
      if (!before.has(n)) before.set(n, []);
      before.get(n)!.push(edge);
    }
  }
  while (queue.length) {
    const rest: DirectedEdge[] = [];
    for (const edge of queue) {
      dead.add(edge);
      for (const b of before.get(edge) ?? []) {
        open.set(b, open.get(b)! - 1);
        if (!open.get(b)) rest.push(b);
      }
    }
    queue = rest;
  }
  return dead;
}
