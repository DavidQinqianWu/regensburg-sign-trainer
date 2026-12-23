import test from "node:test";
import assert from "node:assert/strict";
import { cityDrive, model } from "../fixtures/cityDrive.ts";
import { laneConnections, lanesFor } from "#core/algorithms/roads/lanes.ts";
import { bearing, distance, move } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import type { DirectedEdge } from "#core/algorithms/roads/routing.ts";

const { graph, junctions } = model;
const start = (e: DirectedEdge) => e.road.points[e.i + Number(e.reverse)]!;
const end = (e: DirectedEdge) => e.road.points[e.i + Number(!e.reverse)]!;
const yaw = (e: DirectedEdge) => bearing(start(e), end(e));
const offset = (e: DirectedEdge, lane = 0) =>
  lanesFor(e.road, e.reverse)[lane]!.offset;

// Follow the same lane-centre arcs as the surface checks, one 10 cm sample
// per 60 Hz tick. The driver and examiner have to infer each movement.
function path(first: Point) {
  const points = [first];
  function line(to: Point) {
    const from = points.at(-1)!;
    const length = distance(from, to),
      angle = bearing(from, to);
    const count = Math.ceil(10 * length);
    for (let i = 1; i <= count; i++)
      points.push(move(from, angle, (length * i) / count));
  }
  function arc(center: Point, radius: number, angle: number, turn: number) {
    const count = Math.ceil(10 * Math.abs(turn * radius));
    for (let i = 1; i <= count; i++)
      points.push(move(center, angle + (turn * i) / count, 0, -radius));
  }
  return { points, line, arc };
}

function check(
  from: DirectedEdge,
  to: DirectedEdge,
  lane: number,
  points: Point[],
  turn?: "右转" | "左转" | "驶出环岛",
  prepareAt = 0,
) {
  const label = `${from.road.name} (${end(from)}) → ${to.road.name} (${start(to)}) ${turn ?? "直行"}`;
  for (const omit of turn ? [false, true] : [false]) {
    const { session: car, controls, cycle, examiner, pose } = cityDrive();
    car.currentRoad = from.road;
    const signal = controls.groups.find(
      (g) =>
        g.junction === from.to &&
        g.road === from.road &&
        g.reverse === from.reverse &&
        g.lanes.includes(lane),
    );
    if (signal) {
      while (car.time < 100 && cycle.phase(signal, car.time) !== 2) car.time++;
      assert.equal(cycle.phase(signal, car.time), 2);
    }
    pose(points[0]!, yaw(from), 0);
    for (const [i, p] of points.entries()) {
      const keys = new Set<string>();
      if (turn && !omit) {
        const elapsed = i - prepareAt;
        if (elapsed === 0) car.signal(turn === "左转" ? -1 : 1);
        if (elapsed >= 0 && elapsed < 12) keys.add("LookRear");
        if (elapsed >= 12 && elapsed < 24)
          keys.add(turn === "左转" ? "KeyZ" : "KeyC");
      }
      pose(
        p,
        i ? bearing(points[i - 1]!, p) : yaw(from),
        i ? 6 : 0,
        keys,
        1 / 60,
      );
    }
    assert.equal(car.finished, false, label);
    assert.equal(car.currentEdge?.road.id, to.road.id, label);
    assert.equal(car.currentEdge?.reverse, to.reverse, label);
    assert.deepEqual(
      examiner.findings.map((f) => f.message),
      omit
        ? [
            turn + "前缺少后视镜观察",
            turn + "前缺少过肩观察",
            turn + "前未打转向灯",
          ]
        : [],
      label,
    );
    assert.ok(
      examiner.findings.every((f) => f.kind === "error"),
      label,
    );
  }
}

test("each ordinary junction accepts every legal lane path and detects missing turn checks once", () => {
  const nodes = new Set<number>();
  const tally = { left: 0, right: 0, straight: 0 };
  for (const from of graph.edges) {
    const junction = junctions.at(from.road.id, from.i, from.reverse);
    if (junction?.incoming !== from || junction.ring) continue;
    nodes.add(from.to);
    for (const to of junction.exits) {
      const action = junctions.movement(from, to);
      assert.ok(
        action === "straight" || action === "left" || action === "right",
      );
      for (const link of laneConnections(junctions, from, to)) {
        tally[action]++;
        // The first sample is stopped within 3 m of both approaches' STOP lines.
        const a = yaw(from),
          b = yaw(to);
        const lane = move(end(from), a, 0, offset(from, link.from));
        const route = path(move(lane, a, -13));
        if (action !== "straight") {
          const radius = action === "right" ? 5.5 : -8;
          const pivot = move(lane, b, 0, offset(to, link.to));
          const center = move(pivot, a, -Math.abs(radius), radius);
          route.line(move(center, a, 0, -radius));
          route.arc(center, radius, a, (Math.sign(radius) * Math.PI) / 2);
        }
        route.line(move(start(to), b, 13, offset(to, link.to)));
        check(
          from,
          to,
          link.from,
          route.points,
          action === "straight"
            ? undefined
            : action === "left"
              ? "左转"
              : "右转",
        );
      }
    }
  }
  assert.equal(nodes.size, 14);
  assert.deepEqual(tally, { left: 31, right: 32, straight: 34 });
});

test("all nine roundabout paths require observations and a right signal only at the selected exit", () => {
  const ring = junctions.rings[0]!;
  const center: Point = [116, 0];
  const radius = distance(center, end(ring.entrances[0]!));
  // The two turn circles of radius 6 m are externally tangent to the ring.
  const bend = 6,
    lateral = bend + offset(ring.entrances[0]!);
  const along = Math.sqrt((radius + bend) ** 2 - lateral ** 2);
  const turn = Math.acos(lateral / (radius + bend));
  const tau = 2 * Math.PI;
  assert.equal(ring.entrances.length * ring.exits.length, 9);
  for (const from of ring.entrances)
    for (const to of ring.exits) {
      const a = yaw(from),
        b = yaw(to);
      const route = path(move(center, a, -28, offset(from)));
      route.line(move(center, a, -along, offset(from)));
      route.arc(move(center, a, -along, lateral), bend, a, turn);
      const sweep = (a + turn - (b - turn) + tau) % tau;
      route.arc(center, -radius, a + turn, -sweep);
      const prepareAt = route.points.length - 60;
      route.arc(move(center, b, along, lateral), bend, b - turn, turn);
      route.line(move(center, b, 28, offset(to)));
      check(from, to, 0, route.points, "驶出环岛", prepareAt);
    }
});

test("following the two bends around the school in either direction needs no turn signal", () => {
  for (const reverse of [false, true]) {
    // Both tangent straights join the school loop to the same side street.
    const from = junctions.edge(7, reverse ? 29 : 2, reverse)!;
    const to = junctions.edge(7, reverse ? 2 : 29, reverse)!;
    const route = path(move(end(from), yaw(from), -10, offset(from)));
    const step = reverse ? -1 : 1;
    for (let i = from.i; i !== to.i; i += step) {
      const e = junctions.edge(7, i, reverse)!;
      route.line(move(end(e), yaw(e), 0, offset(e)));
    }
    route.line(move(start(to), yaw(to), 10, offset(to)));
    check(from, to, 0, route.points);
  }
});
