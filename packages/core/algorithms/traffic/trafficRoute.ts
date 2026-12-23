import type { approachMap } from "../roads/approaches.ts";
import {
  carLanes,
  laneConnections,
  lanesFor,
  laneShift,
  laneWidth,
} from "../roads/lanes.ts";
import { bearing, delta, distance, local, move } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";
import type { DirectedEdge as Edge } from "../roads/routing.ts";

type Model = ReturnType<typeof approachMap>;
export type Leg = {
  edge: Edge;
  a: Point;
  yaw: number;
  lane: number;
  offset: number;
  start: number;
  end: number;
  turn: number;
  corner?: number;
  terminal?: boolean;
};

export const start = (e: Edge) => e.road.points[e.i + Number(e.reverse)]!;
export const end = (e: Edge) => e.road.points[e.i + Number(!e.reverse)]!;
export const length = (e: Edge) => distance(start(e), end(e));
export const fitsLargeVehicle = (edge: Edge, width: number) =>
  !edge.road.roundabout &&
  edge.road.kind !== "living_street" &&
  laneWidth(edge.road) >= width + 0.55;

function leg(edge: Edge, lane: number, at: number): Leg {
  return {
    edge,
    lane,
    start: at,
    end: at + length(edge),
    a: start(edge),
    yaw: bearing(start(edge), end(edge)),
    offset: lanesFor(edge.road, edge.reverse)[lane]!.offset,
    turn: 0,
  };
}

// Arrows on real roads do not always match the map at a fork. Stay in the
// lane, which leads to the side its arrow points to.
function nearestLane(model: Model, edge: Edge, lane: number, exits: Edge[]) {
  const yaw = bearing(start(edge), end(edge));
  const lanes = carLanes(edge.road, edge.reverse);
  const own = Math.max(0, lanes.findIndex((l) => l.index === lane));
  const arrow = lanes[own]?.turns.join(";") ?? "";
  const wish = arrow.startsWith("merge") ? 0 : /right/.test(arrow) ? 1 : /left/.test(arrow) ? -1 : 0;
  const cost = (e: Edge) => {
    const turn = delta(bearing(start(e), end(e)), yaw);
    return wish ? -wish * turn : Math.abs(turn);
  };
  const next = exits
    .filter((e) => length(e) && lanesFor(e.road, e.reverse).length)
    .sort((a, b) => cost(a) - cost(b))[0];
  if (!next) return;
  const target = carLanes(next.road, next.reverse);
  const count = target.length;
  const at =
    wish > 0
      ? Math.max(0, count - lanes.length + own)
      : wish < 0
        ? Math.min(own, count - 1)
        : Math.floor(((own + 0.5) * count) / lanes.length);
  const to = target[Math.min(at, count - 1)]!.index;
  return { next, mapping: { to }, movement: model.junctions.movement(edge, next) };
}

// A distance budget bounds each planning pass even on a closed loop.
// Keep the original odometer so every car in a queue can share the route.
export function extendRoute(
  model: Model,
  path: Leg[],
  until: number,
  largeWidth = 0,
  through?: Edge,
) {
  let prev = path.at(-1)!;
  while (!prev.terminal && prev.end < until) {
    const { edge, lane } = prev;
    let exits = model.graph.successors(edge);
    const { deadEnds } = model;
    if (deadEnds && exits.some((e) => !deadEnds.has(e)))
      exits = exits.filter((e) => !deadEnds.has(e));
    const choices = exits.flatMap((next) => {
      if (
        !length(next) ||
        model.unresolved.has(next.road.id) ||
        (largeWidth && !fitsLargeVehicle(next, largeWidth))
      )
        return [];
      // Divert large vehicles at the last fork before a tight roundabout.
      if (
        largeWidth &&
        exits.length > 1 &&
        model.junctions.at(next.road.id, next.i, next.reverse)?.ring
      )
        return [];
      const mapping = laneConnections(model.junctions, edge, next).find(
        (m) => m.from === lane,
      );
      return mapping
        ? [{ next, mapping, movement: model.junctions.movement(edge, next) }]
        : [];
    });
    // A scripted conflict car must pass its designated entry first.
    if (edge === through) through = undefined;
    const choice =
      (!through
        ? choices.find((c) => c.movement === "ring-exit")
        : undefined) ??
      choices.find((c) => c.next.road === edge.road) ??
      choices.find((c) =>
        ["straight", "ring-stay", "bend"].includes(c.movement),
      ) ??
      choices[0] ??
      (deadEnds && nearestLane(model, edge, lane, exits));
    if (!choice) {
      prev.terminal = true;
      break;
    }
    const { movement, mapping, next } = choice;
    if (movement === "left") prev.turn = -1;
    else if (
      movement === "right" ||
      movement === "ring-exit" ||
      movement === "motorway-exit"
    )
      prev.turn = 1;
    else if (edge.road === next.road && mapping.to !== lane)
      prev.turn = Math.sign(mapping.to - lane);
    if (movement === "ring-entry" || movement === "ring-exit")
      prev.corner = 4.5;
    else if (movement === "left" || movement === "right")
      prev.corner = Math.min(7, prev.end - prev.start, length(next));
    prev = leg(next, mapping.to, prev.end);
    path.push(prev);
  }
}

export function corridor(
  model: Model,
  first: Edge,
  at: number,
  lane: number,
  background = false,
  through?: Edge,
) {
  if (
    !lanesFor(first.road, first.reverse)[lane] ||
    !length(first) ||
    model.unresolved.has(first.road.id)
  )
    return [];
  const path = [leg(first, lane, -at)];
  extendRoute(model, path, background ? 320 : 125, 0, through);
  return path;
}

// Look across short shape and stop-line segments. Wait until inside the
// roundabout before announcing an exit. Hold until the chassis clears it.
export function indicatorAt(path: Leg[], at: number, half: number) {
  // Finish the entry arc before starting the exit signal.
  if (path.some((l) => l.corner && !l.turn && Math.abs(l.end - at) <= l.corner))
    return 0;
  for (const l of path) {
    if (l.end - at > 18 + half) break;
    if (!l.turn || at > l.end + Math.max(half, l.corner ?? 0)) continue;
    if (
      l.edge.road.roundabout &&
      at < l.end &&
      !path.find((part) => part.end > at)?.edge.road.roundabout
    )
      continue;
    return l.turn;
  }
  return 0;
}

function onLane(l: Leg, at: number) {
  const progress = (at - l.start) / (l.end - l.start);
  return move(l.a, l.yaw, at - l.start, l.offset + laneShift(l.edge, progress));
}

// Join the two lane centres with a tangent curve. The entrance and exit of
// the roundabout span several short chords, not just the adjoining edge.
function cornerPoint(path: Leg[], corner: Leg, at: number): Point {
  const radius = corner.corner!;
  const from = Math.max(path[0]!.start, corner.end - radius);
  const to = Math.min(path.at(-1)!.end, corner.end + radius);
  const before = path.find((l) => l.end > from)!;
  const after = path.find((l) => l.end >= to)!;
  const a = onLane(before, from),
    b = onLane(after, to);
  const c = move(a, before.yaw, 0.55 * local(b, a, before.yaw).ahead);
  const d = move(b, after.yaw, 0.55 * local(a, b, after.yaw).ahead);
  const t = (at - from) / (to - from),
    u = 1 - t;
  const axis = (i: 0 | 1) =>
    u ** 3 * a[i] + 3 * u * t * (u * c[i] + t * d[i]) + t ** 3 * b[i];
  return [axis(0), axis(1)];
}

export function position(path: Leg[], at: number) {
  const corner = path.find((l) => l.corner && Math.abs(l.end - at) <= l.corner);
  if (corner) return cornerPoint(path, corner, at);
  const i = path.findIndex((l) => l.end >= at);
  const l = path[i] ?? path.at(-1)!;
  const p = onLane(l, at);
  const next = path[i + 1];
  if (i >= 0 && next && at > l.end - 4) {
    const target = onLane(next, next.start);
    const from = onLane(l, l.end);
    const t = 1 - (l.end - at) / Math.min(4, l.end - l.start);
    p[0] += (target[0] - from[0]) * t;
    p[1] += (target[1] - from[1]) * t;
  }
  return p;
}
