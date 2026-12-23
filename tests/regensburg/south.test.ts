import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DrivingSession, sharpestCurvature } from "#core/algorithms/driving/drivingSession.ts";
import { clamp, delta, distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import { carLanes } from "#core/algorithms/roads/lanes.ts";
import type { DirectedEdge } from "#core/algorithms/roads/routing.ts";
import type { Point } from "#core/data/roads.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { bus16In, bus16Out } from "#core/regensburg/journeys.ts";
import { places, placeStart } from "#core/regensburg/places.ts";
import { createWayfinder } from "#core/regensburg/wayfinder.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const { net, model } = map;
const town = mapPoint({ lat: 48.9355, lng: 12.0455 });
const ends = ({ road, i, reverse }: DirectedEdge): [Point, Point] =>
  reverse ? [road.points[i + 1]!, road.points[i]!] : [road.points[i]!, road.points[i + 1]!];
const limit = (edge: DirectedEdge) => map.ruleAt(edge)?.limit ?? 50;

function route(from: DirectedEdge) {
  const cost = new Map([[from, 0]]),
    before = new Map<DirectedEdge, DirectedEdge>(),
    open: [number, DirectedEdge][] = [[0, from]];
  while (open.length) {
    open.sort((a, b) => b[0] - a[0]);
    const [c, edge] = open.pop()!;
    if (c > cost.get(edge)!) continue;
    if (distance(ends(edge)[1], town) < 120) {
      const path = [edge];
      while (before.has(path[0]!)) path.unshift(before.get(path[0]!)!);
      return path;
    }
    for (const next of model.graph.successors(edge)) {
      const total = c + distance(...ends(next)) / (limit(next) / 3.6) + 0.5;
      if (total >= (cost.get(next) ?? Infinity)) continue;
      cost.set(next, total);
      before.set(next, edge);
      open.push([total, next]);
    }
  }
  return [];
}

// A patient driver without other traffic, who ignores signals and indicators.
for (const id of ["bridge", "station", "bus16"])
  test(`the car can be driven from "${id}" to its goal without leaving the road`, () => {
    const start = placeStart(net, id)!;
    const first = model.junctions.edge(start.way, start.segment, start.reverse)!;
    const journey = places.find((p) => p.id === id)!.journey;
    const goal: Point = journey ? [journey.stops.at(-1)![1], journey.stops.at(-1)![2]] : town;
    const path = journey ? [] : route(first);
    const way = journey && createWayfinder(map, journey);
    for (let e: DirectedEdge | undefined = way && first; e; e = way!.next(e)) path.push(e);
    const line: { p: Point; speed: number }[] = [];
    let side = 1.5;
    for (const edge of path) {
      const [a, b] = ends(edge);
      const length = distance(a, b);
      if (length < 0.05) continue;
      const [ux, uz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
      const lane = carLanes(edge.road, edge.reverse).at(-1)?.offset ?? 1.5;
      for (let d = 0; d < length; d += 2) {
        side = Math.min(lane, side + 0.25); // Where a road becomes wider, move over gently.
        line.push({ p: [a[0] + ux * d - uz * side, a[1] + uz * d + ux * side], speed: limit(edge) / 3.6 });
      }
    }
    // Turning right from an outer lane does not go through the middle first.
    for (let i = 0; i < line.length; i++)
      for (let j = Math.min(i + 14, line.length - 1); j > i + 2; j--)
        if (distance(line[i]!.p, line[j]!.p) < 1.8) {
          line.splice(i + 1, j - i - 1);
          break;
        }
    assert.ok(line.length > 5000);
    const session = new DrivingSession(net, undefined, true, model.junctions);
    session.spawn(net.segments.find((s) => s.road.id === start.way && s.i === start.segment)!, start.at, start.reverse);
    const heading = (a: Point, b: Point) => Math.atan2(b[0] - a[0], a[1] - b[1]);
    const course = (k: number) => heading(line[Math.min(k, line.length - 4)]!.p, line[Math.min(k + 3, line.length - 1)]!.p);
    let k = 0,
      height = net.height!(session.p, session.currentRoad);
    for (let t = 0; t < 30 * 1500 && k < line.length - 8; t++) {
      for (let j = k, best = Infinity; j < Math.min(k + 25, line.length); j++) {
        const d = distance(line[j]!.p, session.p);
        if (d < best) [best, k] = [d, j];
      }
      let bend = 0;
      for (let j = 2; j < 26; j += 3) bend = Math.max(bend, Math.abs(delta(course(k + j), course(k))));
      const aim = line[Math.min(line.length - 1, k + Math.max(3, Math.round(session.speed * 0.45)))]!.p;
      const turn = delta(heading(session.p, aim), session.yaw);
      // Finish a turn before speeding up again.
      const pace = Math.abs(turn) > 0.3 || bend > 0.9 ? 4.5 : bend > 0.45 ? 7 : bend > 0.2 ? 13 : 40;
      const speed = Math.min(line[k]!.speed, pace);
      const curvature = (2 * Math.sin(turn)) / distance(session.p, aim);
      const steering = clamp(curvature / sharpestCurvature(session.speed), -1, 1);
      session.advance(1 / 30, { up: session.speed < speed, down: false, brake: session.speed > speed + 1.5, steering: steering || 0.0001 });
      assert.ok(!session.finished, `at ${k} (${session.p.map(Math.round)}) on ${session.currentRoad.name}, ${session.currentRoad.id}, line ${line[k]!.p.map(Math.round)}, ${Math.round(session.speed * 3.6)} km/h`);
      const now = net.height!(session.p, session.currentRoad);
      assert.ok(Math.abs(now - height) < 0.4, `a jump of ${now - height} on ${session.currentRoad.name}`);
      height = now;
    }
    assert.ok(k >= line.length - 8);
    assert.ok(distance(session.p, goal) < 200);
  });
