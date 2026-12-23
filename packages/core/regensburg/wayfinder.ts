import { bearing, delta, distance, move } from "../algorithms/roads/geometry.ts";
import type { DirectedEdge } from "../algorithms/roads/routing.ts";
import type { Point } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import type { Journey } from "./journeys.ts";

export type Turn = "left" | "right" | "straight";
export type Directions = {
  /** What to do next, with the distance. */
  direction: string;
  /** The way ahead, from the car. */
  path: Point[];
  /** Metres to the goal. */
  left: number;
  /** The way through the next junction, if it is near. */
  turn?: Turn;
  /** The next stop on the way, only while the car is on the streets of the journey. */
  stop?: { name: string; metres: number };
};

const ends = ({ road, i, reverse }: DirectedEdge): [Point, Point] =>
  reverse ? [road.points[i + 1]!, road.points[i]!] : [road.points[i]!, road.points[i + 1]!];
const minor = /^(service|track|living_street)$/;
const link = /_link$/;
const metresText = (m: number) => (m >= 950 ? (m / 1000).toFixed(1) + " km" : m >= 100 ? Math.round(m / 50) * 50 + " m" : Math.max(10, Math.round(m / 10) * 10) + " m");

// Directions to the goal of a journey. The best way from every street is
// worked out once, backwards from the goal. A wrong turn then needs no new
// search: the street that the car is on now already knows its way.
export function createWayfinder({ model, ruleAt }: Pick<Regensburg, "model" | "ruleAt">, journey: Journey) {
  const { graph } = model;
  const preferred = new Set(journey.ways);
  const goal: Point = [journey.stops.at(-1)![1], journey.stops.at(-1)![2]];

  const before = new Map<DirectedEdge, DirectedEdge[]>();
  for (const edge of graph.edges)
    for (const next of graph.successors(edge)) {
      const list = before.get(next);
      if (list) list.push(edge);
      else before.set(next, [edge]);
    }
  const cost = new Map<DirectedEdge, number>(),
    metres = new Map<DirectedEdge, number>(), // From the start of the edge.
    next = new Map<DirectedEdge, DirectedEdge>();
  const heap: [number, DirectedEdge][] = [];
  const push = (item: [number, DirectedEdge]) => {
    let i = heap.push(item) - 1;
    for (let up = (i - 1) >> 1; i && heap[up]![0] > item[0]; i = up, up = (i - 1) >> 1) heap[i] = heap[up]!;
    heap[i] = item;
  };
  const pop = () => {
    const top = heap[0]!,
      last = heap.pop()!;
    if (!heap.length) return top;
    let i = 0;
    for (let c = 1; c < heap.length; c = 2 * i + 1) {
      if (c + 1 < heap.length && heap[c + 1]![0] < heap[c]![0]) c++;
      if (heap[c]![0] >= last[0]) break;
      heap[i] = heap[c]!;
      i = c;
    }
    heap[i] = last;
    return top;
  };
  // Seconds behind the wheel. Other streets count several times.
  const effort = (e: DirectedEdge) => (distance(...ends(e)) / ((ruleAt(e)?.limit ?? 50) / 3.6) + 0.3) * (preferred.has(e.road.id) ? 1 : 5);
  let nearest = Infinity;
  for (const e of graph.edges) if (preferred.has(e.road.id)) nearest = Math.min(nearest, distance(ends(e)[1], goal));
  for (const e of graph.edges)
    if (preferred.has(e.road.id) && distance(ends(e)[1], goal) <= nearest + 1) {
      cost.set(e, 0);
      metres.set(e, distance(...ends(e)));
      push([0, e]);
    }
  while (heap.length) {
    const [c, edge] = pop();
    if (c > cost.get(edge)!) continue;
    for (const from of before.get(edge) ?? []) {
      const total = c + effort(from);
      if (total >= (cost.get(from) ?? Infinity)) continue;
      cost.set(from, total);
      next.set(from, edge);
      metres.set(from, metres.get(edge)! + distance(...ends(from)));
      push([total, from]);
    }
  }

  // How far each stop is from the goal, by following the way from the first.
  const stops: { name: string; left: number }[] = [];
  function follow(start: DirectedEdge) {
    const line: { a: Point; b: Point; left: number }[] = [];
    for (let e: DirectedEdge | undefined = start; e; e = next.get(e)) line.push({ a: ends(e)[0], b: ends(e)[1], left: metres.get(e)! });
    return line;
  }
  const along = (p: Point, a: Point, b: Point) => {
    const length = distance(a, b) || 1;
    return Math.max(0, Math.min(length, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / length));
  };
  const first: Point = [journey.stops[0]![1], journey.stops[0]![2]];
  const start = graph.edges
    .filter((e) => preferred.has(e.road.id) && cost.has(e) && Math.min(...ends(e).map((q) => distance(q, first))) < 60)
    .sort((a, b) => metres.get(b)! - metres.get(a)!)[0];
  const line = start ? follow(start) : [];
  let from = 0;
  for (const [name, x, z] of journey.stops) {
    let best = { gap: 40, left: 0, k: -1 };
    for (let k = from; k < line.length; k++) {
      const { a, b, left } = line[k]!;
      const at = along([x, z], a, b);
      const gap = distance([x, z], move(a, bearing(a, b), at));
      if (gap < best.gap) best = { gap, left: left - at, k };
    }
    if (best.k < 0) continue;
    from = best.k;
    stops.push({ name, left: best.left });
  }

  // The direction some metres before or after a node, not of a short piece.
  const course = (edge: DirectedEdge, reach: number) => {
    const [start] = ends(edge);
    let end = start,
      length = 0;
    for (let e: DirectedEdge | undefined = edge; e && length < reach; e = next.get(e)) {
      const [a, b] = ends(e);
      const step = Math.min(distance(a, b), reach - length);
      end = move(a, bearing(a, b), step);
      length += step;
    }
    return bearing(start, end);
  };
  // Somebody who follows the road without a plan would go this way.
  const natural = (edge: DirectedEdge, options: DirectedEdge[], yaw: number) => {
    const bend = (n: DirectedEdge) =>
      Math.abs(delta(bearing(...ends(n)), yaw)) +
      (n.road.id === edge.road.id ? -0.35 : 0) +
      (n.road.name && n.road.name === edge.road.name ? -0.25 : 0) +
      (link.test(n.road.kind ?? "") && !link.test(edge.road.kind ?? "") ? 0.7 : 0) +
      (minor.test(n.road.kind ?? "") && !minor.test(edge.road.kind ?? "") ? 0.7 : 0);
    return options.reduce((a, b) => (bend(b) < bend(a) ? b : a));
  };
  const streetAfter = (edge: DirectedEdge) => {
    let length = 0;
    for (let e: DirectedEdge | undefined = edge; e && length < 120; e = next.get(e)) {
      if (e.road.name && !e.road.roundabout) return e.road.name;
      length += distance(...ends(e));
    }
    return "";
  };
  const into = (edge: DirectedEdge) => {
    const name = streetAfter(edge);
    return name ? "，进入 " + name : "";
  };

  // What to do at the end of an edge, if that needs saying.
  function manoeuvre(edge: DirectedEdge, yaw: number): { text: string; turn: Turn } | undefined {
    const to = next.get(edge);
    if (!to) return;
    if (to.road.roundabout && !edge.road.roundabout) {
      let exit = 0,
        out: DirectedEdge | undefined = to;
      for (; out?.road.roundabout; out = next.get(out)) if (graph.successors(out).some((n) => !n.road.roundabout)) exit++;
      if (!out) return;
      const turn = delta(course(out, 15), yaw);
      return { text: `进环岛，第 ${exit} 个出口驶出` + into(out), turn: turn < -0.7 ? "left" : turn > 0.7 ? "right" : "straight" };
    }
    if (edge.road.roundabout) return;
    const options = graph.successors(edge).filter((n) => n === to || !minor.test(n.road.kind ?? "") || minor.test(edge.road.kind ?? ""));
    const turn = delta(course(to, 18), yaw);
    const usual = natural(edge, options, yaw);
    const named = to.road.name !== edge.road.name;
    if (Math.abs(turn) > 0.65 && (options.length > 1 || named)) return { text: (turn < 0 ? "左转" : "右转") + into(to), turn: turn < 0 ? "left" : "right" };
    if (usual === to || options.length < 2) return;
    // A fork: compare where both branches lead, not how they begin.
    const side = delta(course(to, 40), bearing(...ends(usual)));
    return { text: (side < 0 ? "靠左" : "靠右") + (link.test(to.road.kind ?? "") ? "驶出" : "") + into(to), turn: "straight" };
  }

  let last: DirectedEdge | undefined;
  return {
    stops,
    /** Whether directions exist from here. */
    knows: (edge: DirectedEdge) => cost.has(edge),
    next: (edge: DirectedEdge) => next.get(edge),
    guide(p: Point, current: DirectedEdge | undefined, reach: number): Directions | undefined {
      // Between two streets the last one still tells the way.
      const edge = current ?? last;
      if (!edge || !cost.has(edge)) return;
      last = edge;
      const [a, b] = ends(edge);
      const left = Math.max(0, metres.get(edge)! - along(p, a, b));
      const path: Point[] = [p];
      let length = 0,
        said: { text: string; turn: Turn; at: number } | undefined;
      const trail: Point[] = [a];
      for (let e: DirectedEdge | undefined = edge; e; e = next.get(e)) {
        const end = ends(e)[1];
        length += distance(e === edge ? move(a, bearing(a, b), along(p, a, b)) : ends(e)[0], end);
        if (length <= reach || path.length < 2) path.push(end);
        else if (said || length > 2500) break;
        if (!said) {
          // Look back a few metres: the last piece may be very short.
          let back = trail.length - 1;
          while (back && distance(trail[back]!, end) < 10) back--;
          const step = manoeuvre(e, bearing(trail[back]!, end));
          if (step) said = { ...step, at: length };
        }
        trail.push(end);
      }
      const arriving = left < 60 && left < (said?.at ?? Infinity);
      const direction = arriving
        ? "到达 " + journey.goal
        : said
          ? said.at < 25
            ? "现在" + said.text
            : metresText(said.at) + " 后" + said.text
          : "沿 " + (streetAfter(edge) || "这条路") + " 直行";
      const stop = preferred.has(edge.road.id) ? stops.find((s) => s.left < left - 3) : undefined;
      return { direction, path, left, ...(said && said.at < 150 && { turn: said.turn }), ...(stop && { stop: { name: stop.name, metres: left - stop.left } }) };
    },
  };
}
export type Wayfinder = ReturnType<typeof createWayfinder>;
