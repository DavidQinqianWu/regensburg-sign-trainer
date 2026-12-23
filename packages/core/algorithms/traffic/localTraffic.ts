import { carLanes, laneShift } from "../roads/lanes.ts";
import { bearing, distance, local, move } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";
import type { DirectedEdge } from "../roads/routing.ts";

export const motorLimit = 30;

type Source = {
  edge: DirectedEdge;
  lane: number;
  at: number;
  p: Point;
  ready: number;
};

// A distant car is just a potential entry on a lane. No route, actor,
// collision checks or meshes exist until the player reaches the area.
export function trafficSources(edges: DirectedEdge[], seed: number) {
  const sources: Source[] = [];
  for (const edge of edges) {
    if (!edge.road.trafficSource) continue;
    const { points } = edge.road;
    const a = points[edge.i + Number(edge.reverse)]!;
    const b = points[edge.i + Number(!edge.reverse)]!;
    const length = distance(a, b);
    const lane = carLanes(edge.road, edge.reverse).at(-1);
    if (!lane || length < 24) continue;
    for (let at = 12; at <= length - 10; at += 19) {
      const offset = lane.offset + laneShift(edge, at / length);
      const p = move(a, bearing(a, b), at, offset);
      sources.push({ edge, lane: lane.index, at, p, ready: 0 });
    }
  }
  // Independent of the seeded leading queue and authored encounters.
  for (let i = sources.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [sources[i], sources[j]] = [sources[j]!, sources[i]!];
  }
  return sources;
}

export function inActivationRange(
  p: Point,
  ego: { p: Point; yaw: number },
  initial: boolean,
  // Open roads can be seen much further than the streets of a small town.
  open = false,
) {
  const d = distance(p, ego.p);
  if (d < (initial ? 23 : open ? 130 : 65) || d > (open ? 280 : 120))
    return false;
  const { ahead, right } = local(p, ego.p, ego.yaw);
  return ahead >= (open ? -170 : -70) && Math.abs(right) <= (open ? 160 : 95);
}
