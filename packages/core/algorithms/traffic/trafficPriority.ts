import { roadWidth } from "../roads/lanes.ts";
import { bearing, clamp, distance, local } from "../roads/geometry.ts";
import type { Point, Road } from "../../data/roads.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import { end, type Leg } from "./trafficRoute.ts";
import { driver, footprint } from "./trafficFootprint.ts";
import type { Actor } from "./trafficSimulation.ts";

type Driver = Pick<Actor, "p" | "yaw" | "speed"> & {
  currentEdge?: DirectedEdge;
};
type Vehicle = Actor & { path: Leg[]; cruise: number; background?: boolean };

export const stopMargin = 0.55;
export const turnSpeed = 4;
export function acceleration(a: Vehicle) {
  if (a.kind !== "car") return 1.6;
  return a.background ? 2 + (a.variant % 9) / 10 : 2.6;
}

export function controlAt({ edge }: Leg) {
  return edge.road.controls?.find(
    (c) => c.node === edge.to && c.reverse === edge.reverse,
  );
}

// Allow time for the rear bumper to clear the crossing, including the
// run-up from the stop bar. Include walking speed when crossing into or
// out of a shared street.
export function crossingSeconds(
  a: Vehicle,
  line: Leg,
  approach: Leg,
  exit?: Leg,
) {
  const walking = Math.min(7 / 3.6, (a.cruise * 7) / 50);
  const normal = Math.min(turnSpeed, a.cruise);
  const before = approach.edge.road.kind === "living_street" ? walking : normal;
  const after = exit?.edge.road.kind === "living_street" ? walking : normal;
  const half = footprint[a.kind].length / 2;
  const startup = (speed: number, target: number) =>
    Math.max(0, target - speed) ** 2 / (2 * acceleration(a) * target);
  return (
    (approach.end - line.end + stopMargin + half) / before +
    startup(a.speed, before) +
    (half + 4) / after +
    startup(before, after)
  );
}

// A circulating driver approaches along an arc. A straight heading ray
// misses vehicles just a quarter of a lap away from the merge.
export function ringDistances(ring: Road) {
  return circuitDistances(
    ring,
    ring.points,
    (edge) => (edge.road === ring ? edge.i : undefined),
  );
}

// OSM often splits one ring into several ways. Number their segments in
// driving order, so a distance around the ring does not depend on the split.
export function ringCircuit(edges: DirectedEdge[]) {
  const index = new Map(edges.map((e, i) => [e, i]));
  const points = edges.map((e) => e.road.points[e.i + Number(e.reverse)]!);
  points.push(points[0]!);
  return circuitDistances(edges[0]!.road, points, (e) => index.get(e));
}

function circuitDistances(
  ring: Road,
  points: Point[],
  indexOf: (edge: DirectedEdge) => number | undefined,
) {
  const offsets = [0];
  for (let i = 1; i < points.length; i++)
    offsets.push(offsets[i - 1]! + distance(points[i - 1]!, points[i]!));
  const lap = offsets.at(-1)!;
  return (ego: Driver, entry: Leg, seconds: number) => {
    const edge = ego.currentEdge;
    const own = edge && indexOf(edge);
    if (edge && own === undefined) return false;
    const target = offsets[indexOf(entry.edge) ?? 0]!;
    const first = own ?? 0;
    const last = own ?? points.length - 2;
    for (let i = first; i <= last; i++) {
      const p = points[i]!,
        yaw = bearing(p, points[i + 1]!);
      const q = local(ego.p, p, yaw);
      const length = offsets[i + 1]! - offsets[i]!;
      if (
        !edge &&
        (q.ahead < 0 ||
          q.ahead > length ||
          Math.abs(q.right) > roadWidth(ring) / 2 ||
          Math.cos(yaw - ego.yaw) < 0.6)
      )
        continue;
      const at = offsets[i]! + clamp(q.ahead, 0, length);
      const ahead = (target - at + lap) % lap;
      const margin = driver.length / 2 + 4;
      return (
        ahead < margin + seconds * Math.max(0, ego.speed) ||
        lap - ahead < margin
      );
    }
    return false;
  };
}

export function circulatingConflict(
  other: Vehicle,
  entry: Leg,
  seconds: number,
) {
  // A queue behind another yield line has no claim on the ring.
  const current = other.path.find((l) => l.end > other.at);
  if (!current?.edge.road.roundabout) return false;
  for (const l of other.path) {
    if (l.end < other.at) continue;
    if (!l.edge.road.roundabout) break;
    if (l.edge.to !== entry.edge.from) continue;
    // The exit peels off before the incoming lane joins.
    if (l.turn === 1 && l.end - other.at <= (l.corner ?? 0)) return false;
    return (
      l.end - other.at <
      seconds * Math.max(4, other.speed) + footprint[other.kind].length / 2 + 4
    );
  }
  return false;
}

// Reserve space on the receiving lane for vehicles already committed
// to this exit. A queue can grow while a driver travels around the island.
export function plannedRingExit(a: Vehicle, committed?: Leg) {
  const index = committed
    ? a.path.indexOf(committed) + 1
    : a.path.findIndex((l) => l.end > a.at);
  if (!a.path[index]?.edge.road.roundabout) return;
  return a.path.find((l, i) => i > index && !l.edge.road.roundabout)?.edge;
}

// Earliest arrival along the planned route. A car on a different arm
// cannot reach the priority road at cruising speed through a tight turn.
function canArrive(other: Vehicle, arrival: Leg, seconds: number) {
  const target = arrival.end - footprint[other.kind].length / 2 - 4;
  if (target - other.at > seconds * other.cruise) return false;
  const rate = acceleration(other);
  let speed = other.speed,
    at = other.at;
  function travel(until: number, cap: number) {
    const metres = Math.min(until, target) - at;
    if (metres <= 0) return;
    const start = Math.min(speed, cap);
    speed = Math.min(cap, Math.sqrt(start * start + 2 * rate * metres));
    const run = (speed - start) / rate;
    seconds -= run + Math.max(0, metres - ((speed + start) * run) / 2) / cap;
    at += metres;
  }
  for (const leg of other.path) {
    if (leg.end >= arrival.end || at >= target) break;
    if (!leg.corner || leg.end + leg.corner <= at) continue;
    travel(leg.end - leg.corner, other.cruise);
    travel(leg.end + leg.corner, Math.min(turnSpeed, other.cruise));
  }
  travel(target, other.cruise);
  return seconds >= 0;
}

export function reachesJunction(
  other: Driver | Vehicle,
  approach: Leg,
  seconds: number,
) {
  if (
    "path" in other &&
    other.kind !== "pedestrian" &&
    other.kind !== "bicycle"
  ) {
    const arrival = other.path.find(
      (l) => l.edge.to === approach.edge.to && l.end >= other.at,
    );
    if (arrival && Math.abs(Math.cos(arrival.yaw - approach.yaw)) < 0.65)
      return canArrive(other, arrival, seconds);
  }
  // Also cover the player's current heading and cars clearing the node.
  const alignment = Math.cos(other.yaw - approach.yaw);
  // Opposite through lanes on the two minor arms do not intersect.
  if (alignment > 0.8 || (alignment < -0.8 && !approach.turn)) return false;
  const q = local(end(approach.edge), other.p, other.yaw);
  return (
    Math.abs(q.right) < 6 && q.ahead > -5 && q.ahead < 6 + seconds * other.speed
  );
}

// Once the nose has crossed a give-way line, keep the junction clear
// until the back of the vehicle has left the turning arc.
export function committedApproach(a: Vehicle) {
  if (a.kind === "pedestrian" || a.kind === "bicycle") return;
  const half = footprint[a.kind].length / 2;
  for (let i = 0; i < a.path.length - 1; i++) {
    const line = a.path[i]!;
    if (line.end >= a.at + half + stopMargin - 1e-6) break;
    const approach = a.path[i + 1]!;
    if (a.at > approach.end + half + (approach.corner ?? 4)) continue;
    const control = controlAt(line);
    if (control?.stop || control?.yield) return approach;
  }
}

// In the unsigned T, only traffic approaching from the right has
// precedence. A vehicle receding on that arm cannot cross our path.
export function fromRight(other: Driver | Vehicle, center: Point, yaw: number) {
  const offset = local(other.p, center, yaw);
  if (Math.abs(offset.ahead) > 3.5 || offset.right < -3) return false;
  const toward = Math.sin(yaw - other.yaw);
  if (toward < 0.6) return false;
  const half =
    "kind" in other ? footprint[other.kind].length / 2 : driver.length / 2;
  const speed =
    "path" in other ? Math.max(turnSpeed, other.speed) : other.speed;
  return offset.right - half <= 3.5 + 3.5 * speed;
}
