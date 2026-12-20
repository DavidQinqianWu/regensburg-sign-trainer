import { bearing, delta, distance } from "./geometry.ts";
import { connectsAt, type DirectedEdge, type RoutingGraph } from "./routing.ts";
import type { Traffic } from "../../data/traffic.ts";

export type Ring = {
  ways: number[];
  nodes: number[];
  entrances: DirectedEdge[];
  exits: DirectedEdge[];
  closed: boolean;
};

export type Junction = {
  node: number;
  incoming: DirectedEdge;
  kind:
    | "t"
    | "cross"
    | "multi"
    | "split"
    | "roundabout"
    | "mini"
    | "motorway-entry"
    | "motorway-exit"
    | "unknown";
  exits: DirectedEdge[];
  ring?: Ring;
};

export type Movement =
  | "ring-entry"
  | "ring-stay"
  | "ring-exit"
  | "motorway-entry"
  | "motorway-exit"
  | "bend"
  | "straight"
  | "left"
  | "right"
  | "unknown";

function heading({ road, i, reverse }: DirectedEdge) {
  const a = road.points[i]!,
    b = road.points[i + 1]!;
  if (distance(a, b) === 0) return NaN;
  return reverse ? bearing(b, a) : bearing(a, b);
}

// Keep the full set of ports even for a broken ring, but only order them
// when there is one legal circuit covering every segment.
function collectRings(
  graph: RoutingGraph,
  incident: Map<number, DirectedEdge[]>,
) {
  const byNode = new Map<number, Ring>();
  const rings: Ring[] = [];
  for (const first of graph.edges) {
    if (!first.road.roundabout || byNode.has(first.from)) continue;
    const component = new Set([first.from]);
    for (const node of component) {
      for (const e of incident.get(node)!) {
        if (e.road.roundabout) component.add(e.from).add(e.to);
      }
    }
    const ordered = new Set<number>();
    let current = first;
    while (!ordered.has(current.from)) {
      ordered.add(current.from);
      const next = graph.successors(current).filter((e) => e.road.roundabout);
      if (next.length !== 1) break;
      current = next[0]!;
    }
    const closed =
      current === first &&
      ordered.size === component.size &&
      [...component].every(
        (n) =>
          incident.get(n)!.filter((e) => e.from === n && e.road.roundabout)
            .length === 1,
      );
    const nodes = [...(closed ? ordered : component)];
    const ring: Ring = { nodes, closed, ways: [], entrances: [], exits: [] };
    const ways = new Set<number>();
    for (const n of nodes) {
      byNode.set(n, ring);
      for (const e of incident.get(n)!) {
        if (e.road.roundabout && e.from === n) ways.add(e.road.id);
        if (e.to !== n) continue;
        const next = graph.successors(e);
        if (e.road.roundabout)
          ring.exits.push(...next.filter((s) => !s.road.roundabout));
        else if (next.some((s) => s.road.roundabout)) ring.entrances.push(e);
      }
    }
    ring.ways = [...ways];
    rings.push(ring);
  }
  return { rings, byNode };
}

export function buildJunctions(
  graph: RoutingGraph,
  observations: Traffic["observations"] = [],
) {
  const minis = new Set(
    observations
      .filter(
        (o) => o.category === "mini_roundabout" && o.source === "osm_node",
      )
      .map((o) => Number(o.id)),
  );
  const incident = new Map<number, DirectedEdge[]>();
  const index = new Map<string, DirectedEdge>();
  const key = (id: number, i: number, reverse: boolean) =>
    `${id}:${i}:${+reverse}`;
  for (const e of graph.edges) {
    index.set(key(e.road.id, e.i, e.reverse), e);
    for (const n of [e.from, e.to]) {
      if (!incident.has(n)) incident.set(n, []);
      incident.get(n)!.push(e);
    }
  }
  const edge = (way: number, segment: number, reverse = false) =>
    index.get(key(way, segment, reverse));
  const { rings, byNode } = collectRings(graph, incident);
  const other = (e: DirectedEdge, n: number) => (e.from === n ? e.to : e.from);
  const armsAt = ({ road, to }: DirectedEdge) =>
    incident.get(to)!.filter((e) => connectsAt(road, e.road, to));
  const degree = (n: number, arms: DirectedEdge[]) =>
    new Set(arms.map((e) => other(e, n))).size;

  // Two opposed one-way arms with the same street name can meet at a fork
  // or at opposite ends of the short way across the central reservation.
  function split(n: number, arms: DirectedEdge[]) {
    const oneWay = (e: DirectedEdge) => !graph.allows(e.road.id, !e.reverse);
    for (const a of arms) {
      if (!a.road.name || !oneWay(a)) continue;
      const opposed = (b: DirectedEdge) =>
        b.road.id !== a.road.id &&
        b.road.name === a.road.name &&
        oneWay(b) &&
        Math.cos(heading(a) - heading(b)) < -0.75;
      if (arms.some((b) => (b.from === n) !== (a.from === n) && opposed(b)))
        return true;
      for (const link of arms) {
        const m = other(link, n);
        if (link.road.name === a.road.name) continue;
        if (
          distance(link.road.points[link.i]!, link.road.points[link.i + 1]!) >
          45
        )
          continue;
        if (
          incident
            .get(m)!
            .some((b) => connectsAt(link.road, b.road, m) && opposed(b))
        )
          return true;
      }
    }
    return false;
  }

  function kind(incoming: DirectedEdge): Junction["kind"] | undefined {
    const node = incoming.to;
    const arms = armsAt(incoming);
    if (minis.has(node)) return "mini";
    if (byNode.has(node)) {
      if (!byNode.get(node)!.closed) return "unknown";
      return arms.some((e) => !e.road.roundabout) ? "roundabout" : undefined;
    }
    const ramps = arms.filter((e) => e.road.kind === "motorway_link");
    if (ramps.length && arms.some((e) => e.road.kind === "motorway")) {
      if (ramps.every((e) => e.to === node)) return "motorway-entry";
      if (ramps.every((e) => e.from === node)) return "motorway-exit";
      return "unknown";
    }
    const count = degree(node, arms);
    if (count < 3) return;
    if (split(node, arms)) return "split";
    if (count === 3) {
      // Require one approximately continuous axis. Leave Y forks unresolved.
      const bearings = arms.map(
        (e) => heading(e) + (e.to === node ? Math.PI : 0),
      );
      return bearings.some((a) => bearings.some((b) => Math.cos(a - b) < -0.8))
        ? "t"
        : "unknown";
    }
    return count === 4 ? "cross" : "multi";
  }

  function movement(from: DirectedEdge, to: DirectedEdge): Movement {
    if (!graph.successors(from).includes(to)) return "unknown";
    const node = from.to;
    if (from.road.roundabout || to.road.roundabout) {
      if (!byNode.get(node)?.closed) return "unknown";
      if (!from.road.roundabout) return "ring-entry";
      return to.road.roundabout ? "ring-stay" : "ring-exit";
    }
    const shape = kind(from);
    if (shape === "mini" || shape === "unknown") return "unknown";
    if (from.road.kind === "motorway_link" && to.road.kind === "motorway")
      return shape === "motorway-entry" ? "motorway-entry" : "unknown";
    if (from.road.kind === "motorway" && to.road.kind === "motorway_link")
      return shape === "motorway-exit" ? "motorway-exit" : "unknown";
    const angle = delta(heading(to), heading(from));
    if (!Number.isFinite(angle)) return "unknown";
    if (Math.abs(angle) < Math.PI / 6) return "straight";
    if (from.from === to.to || Math.abs(angle) > (5 * Math.PI) / 6)
      return "unknown";
    if (!shape || from.road === to.road) return "bend";
    return angle > 0 ? "right" : "left";
  }

  function at(
    way: number,
    segment: number,
    reverse = false,
  ): Junction | undefined {
    let current = edge(way, segment, reverse);
    const seen = new Set<DirectedEdge>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const node = current.to;
      const exits = graph.successors(current);
      const type = kind(current);
      if (type)
        return {
          node,
          incoming: current,
          kind: type,
          exits,
          ring: byNode.get(node),
        };
      current = exits.length === 1 ? exits[0] : undefined;
    }
  }
  return { at, movement, edge, rings };
}
