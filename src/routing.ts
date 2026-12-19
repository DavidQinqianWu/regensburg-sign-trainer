import type { Road } from "./roads.ts";
import { roadLayer } from "./roadVisibility.ts";

export type Tags = Record<string, string>;
type Restriction = {
  id: number;
  from: number;
  via: number;
  to: number;
  // An authored cross street can continue through the via node as a
  // single way. Its two departing edges then have the same way ID.
  toReverse?: boolean;
  rule: string;
};
export type RoutingData = {
  ways: Record<number, Tags>;
  restrictions: Restriction[];
  unsupported: {
    kind: "way" | "relation";
    id: number;
    reason: string;
    wayIds?: number[];
  }[];
};

export type DirectedEdge = {
  road: Road;
  i: number; // Index of the underlying segment in the exported way.
  reverse: boolean;
  from: number;
  to: number;
};

const accessModes = ["motorcar", "motor_vehicle", "vehicle", "access"];
const publicAccess = new Set(["yes", "permissive", "designated"]);
const nonMotor = new Set([
  "pedestrian",
  "cycleway",
  "footway",
  "steps",
  "bridleway",
  "path",
]);

// Ordinary passenger car, no special permit, delivery or local destination.
// city.ts normalizes oneway=-1 by reversing the geometry and node IDs.
function permits(road: Road, tags: Tags, reverse: boolean) {
  const backward = reverse !== (tags.oneway === "-1");
  const direction = backward ? "backward" : "forward";
  const one =
    tags["oneway:motorcar"] ??
    tags["oneway:motor_vehicle"] ??
    tags["oneway:vehicle"] ??
    tags.oneway ??
    (road.roundabout || road.kind === "motorway" ? "yes" : "no");
  if (!(
    ["no", "0", "false"].includes(one) ||
    (backward ? one === "-1" : ["yes", "1", "true"].includes(one))
  ))
    return false;
  if (Object.keys(tags).some((k) => k.endsWith(":conditional"))) return false;
  for (const mode of accessModes) {
    const value = tags[mode + ":" + direction] ?? tags[mode];
    if (value) return publicAccess.has(value);
  }
  return !nonMotor.has(road.kind ?? "");
}

function atEnd(road: Road, node: number) {
  return road.nodeIds?.[0] === node || road.nodeIds?.at(-1) === node;
}

// Callers already matched the same OSM node. Bridges and tunnels can
// join surface roads where both ways end, not at interior crossings.
export function connectsAt(a: Road, b: Road, node: number) {
  return roadLayer(a) === roadLayer(b) || (atEnd(a, node) && atEnd(b, node));
}

export function buildRouting(roads: Road[], data: RoutingData) {
  const edges: DirectedEdge[] = [];
  const outgoing = new Map<number, DirectedEdge[]>();
  const rules = new Map<number, Restriction[]>();
  const forwardWays = new Set<number>();
  const reverseWays = new Set<number>();
  for (const restriction of data.restrictions) {
    if (!rules.has(restriction.via)) rules.set(restriction.via, []);
    rules.get(restriction.via)!.push(restriction);
  }
  for (const road of roads) {
    const nodes = road.nodeIds;
    if (!nodes || nodes.length < 2 || nodes.length !== road.points.length)
      continue;
    const tags = data.ways[road.id] ?? {};
    for (const reverse of [false, true]) {
      if (!permits(road, tags, reverse)) continue;
      for (let i = 0; i < nodes.length - 1; i++) {
        const from = nodes[reverse ? i + 1 : i]!;
        const to = nodes[reverse ? i : i + 1]!;
        if (from === to) continue;
        const edge = { road, i, reverse, from, to };
        edges.push(edge);
        (reverse ? reverseWays : forwardWays).add(road.id);
        if (!outgoing.has(from)) outgoing.set(from, []);
        outgoing.get(from)!.push(edge);
      }
    }
  }

  function allows(wayId: number, reverse = false) {
    return (reverse ? reverseWays : forwardWays).has(wayId);
  }
  function successors(edge: DirectedEdge) {
    const via = edge.to;
    const applicable =
      rules.get(via)?.filter((r) => r.from === edge.road.id) ?? [];
    const only = applicable.filter((r) => r.rule.startsWith("only_"));
    return (outgoing.get(via) ?? []).filter((next) => {
      if (!connectsAt(edge.road, next.road, via)) return false;
      const backtrack = edge.road === next.road && edge.i === next.i;
      if (
        backtrack &&
        !only.some((r) => r.rule === "only_u_turn" && r.to === next.road.id)
      )
        return false;
      const matches = (r: Restriction) =>
        r.to === next.road.id &&
        (r.toReverse === undefined || r.toReverse === next.reverse) &&
        (r.from !== r.to || r.rule.endsWith("_u_turn") === backtrack);
      if (only.length && !only.some(matches)) return false;
      return !applicable.some((r) => r.rule.startsWith("no_") && matches(r));
    });
  }
  return { edges, allows, successors, unsupported: data.unsupported };
}
export type RoutingGraph = ReturnType<typeof buildRouting>;
