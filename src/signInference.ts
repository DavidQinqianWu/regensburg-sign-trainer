import type { approachMap } from "./approaches.ts";
import type { Junction } from "./junctions.ts";
import { roadWidth } from "./lanes.ts";
import { ruleVersion } from "./roadRules.ts";
import { bearing, distance, mapPoint, move, type Point } from "./roads.ts";
import type { DirectedEdge } from "./routing.ts";
import type { Marker, Traffic } from "./traffic.ts";

type Model = ReturnType<typeof approachMap>;
export type Candidate = {
  code: string | null;
  way: number;
  node: number;
  reverse: boolean;
  segment: number;
  point: Point;
  heading: number;
  version: string;
  basis: string;
  evidence: string[];
  source: "inferred" | "simulated";
};

function proposed(
  edge: DirectedEdge,
  node: number,
  code: string | null,
  basis: string,
  simulated = false,
): Candidate {
  const { road, i, reverse } = edge;
  const start = road.points[i + Number(reverse)]!,
    end = road.points[i + Number(!reverse)]!;
  const yaw = bearing(start, end);
  const entrance = code === "330.1";
  return {
    code,
    node,
    way: road.id,
    segment: i,
    reverse,
    version: ruleVersion,
    point: move(
      entrance ? start : end,
      yaw,
      (entrance ? 1 : -1) * Math.min(4, distance(start, end) / 2),
      roadWidth(road) / 2 + 0.65,
    ),
    heading: ((yaw * 180) / Math.PI + 360) % 360,
    evidence: ["way/" + road.id, "node/" + node, "segment/" + i],
    basis,
    source: simulated ? "simulated" : "inferred",
  };
}

export function inferSigns(
  j: Junction,
  existing: Marker[],
  mode: "familiar" | "training" | "exam" = "familiar",
): Candidate[] {
  const edge = j.incoming,
    { road, reverse } = edge;
  const end = road.points[edge.i + Number(!reverse)]!;
  const nearby = existing.filter(
    (s) =>
      (!s.match ||
        s.match.reverse === null ||
        s.match.reverse === reverse ||
        s.direction === "unknown") &&
      (s.candidateWay === road.id ||
        s.match?.alternatives.includes(road.id) ||
        (s.candidateWay === null && distance(mapPoint(s), end) < 12)),
  );
  const codes = new Set(nearby.flatMap((s) => s.stack ?? [s.code]));
  const controls = road.controls?.filter((c) => c.reverse === reverse) ?? [];
  if (
    road.kind === "service" ||
    controls.some((c) => !c.yield) ||
    ["206", "301", "306", "209"].some((code) => codes.has(code))
  )
    return [];
  if (
    j.kind === "roundabout" &&
    j.ring?.closed &&
    j.ring.entrances.filter((e) => e.road.kind !== "service").length >= 3 &&
    !road.roundabout &&
    j.exits.some((e) => e.road.roundabout)
  ) {
    const candidates: Candidate[] = [];
    if (!controls.some((c) => c.yield) && !codes.has("205"))
      candidates.push(
        proposed(edge, j.node, "205", "VwV-StVO 215 III · 环岛入口让行"),
      );
    if (!codes.has("215"))
      candidates.push(
        proposed(edge, j.node, "215", "VwV-StVO 215 III · 已闭合环岛入口"),
      );
    return candidates;
  }
  if (
    j.kind === "motorway-entry" &&
    road.kind === "motorway_link" &&
    road.profile?.directionSource === "oneway" &&
    j.exits.some((e) => e.road.kind === "motorway") &&
    !["330.1", "330.2", "331.1", "331.2"].some((c) => codes.has(c))
  ) {
    const i = reverse ? road.points.length - 2 : 0;
    return [
      proposed(
        { ...edge, i },
        j.node,
        "330.1",
        "VwV-StVO 330.1 I · 匝道起点附近",
      ),
    ];
  }
  if (
    mode !== "training" ||
    controls.length ||
    !["t", "cross"].includes(j.kind) ||
    road.kind !== "residential" ||
    codes.has("205") ||
    codes.has("215") ||
    road.rules?.priority_road
  )
    return [];
  const main = j.exits.find(
    (e) => e.road.rules?.priority_road === "designated",
  );
  if (main) {
    const sign = proposed(
      edge,
      j.node,
      "205",
      "训练 · 支路接已标记优先道路",
      true,
    );
    sign.evidence.push("priority_road/" + main.road.id);
    return [sign];
  }
  if (
    j.exits.length >= 2 &&
    j.exits.every(
      (e) => e.road.kind === "residential" && !e.road.rules?.priority_road,
    )
  )
    return [
      proposed(
        edge,
        j.node,
        null,
        "训练 · 普通居民区无牌路口，StVO §8(1)",
        true,
      ),
    ];
  return [];
}

export function candidateMarker(c: Candidate): Marker {
  return {
    id: ["generated", c.way, c.node, c.segment, Number(c.reverse), c.code].join(
      "-",
    ),
    lat: 49.028 - c.point[1] / 111195,
    lng: 12.13 + c.point[0] / 72945,
    code: c.code,
    value: c.basis,
    observed: null,
    heading: c.heading,
    direction: "estimate",
    candidateWay: c.way,
    offset: null,
    inference: c,
    match: {
      segment: c.segment,
      reverse: c.reverse,
      lanes: null,
      controls: [],
      alternatives: [],
    },
  };
}

// Require a direct ordinary-road connection at the entrance. A fragment of
// a longer ramp or interchange is not enough to place a motorway start sign.
export function inferredMarkers(model: Model, traffic: Traffic): Marker[] {
  const { graph, junctions, unresolved } = model;
  const starts = new Set<number>(),
    ambiguous = new Set<number>();
  const portals = [...junctions.rings.flatMap((r) => r.entrances)];
  for (const edge of graph.edges) {
    if (
      edge.road.kind === "motorway_link" &&
      graph.successors(edge).some((e) => e.road.kind === "motorway")
    )
      portals.push(edge);
    if (edge.road.kind === "motorway" || edge.road.kind === "motorway_link")
      ambiguous.add(edge.to);
    else if (!edge.road.kind?.startsWith("trunk")) starts.add(edge.to);
  }
  const markers = new Map<string, Marker>();
  for (const e of portals) {
    if (unresolved.has(e.road.id)) continue;
    const j = junctions.at(e.road.id, e.i, e.reverse);
    if (!j || j.incoming !== e) continue;
    if (j.kind === "motorway-entry") {
      const start = e.road.nodeIds?.at(e.reverse ? -1 : 0);
      if (!start || !starts.has(start) || ambiguous.has(start)) continue;
    }
    const candidates = inferSigns(j, traffic.signs);
    const first = candidates[0];
    if (!first?.code) continue;
    const marker = candidateMarker(first);
    if (candidates.length > 1) marker.stack = candidates.map((c) => c.code!);
    markers.set(marker.id, marker);
  }
  return [...markers.values()];
}
