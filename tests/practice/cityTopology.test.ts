import test from "node:test";
import assert from "node:assert/strict";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { approachControl, places, streetStart } from "#core/practice/cityStreets.ts";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import {
  laneConnections,
  lanesFor,
  laneShift,
} from "#core/algorithms/roads/lanes.ts";
import {
  bearing,
  distance,
  local,
  mapPoint,
  move,
} from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import type { DirectedEdge } from "#core/algorithms/roads/routing.ts";
import { laneArrows } from "#core/algorithms/roads/roadPaint.ts";
import { practiceSurface } from "#core/practice/practiceSurface.ts";
import { practiceMarkings } from "#core/practice/practiceMarkings.ts";

const { city, traffic } = practiceMap();
const { graph, junctions } = approachMap(city, traffic);
const net = roadNetwork(city);
const { asphalt } = practiceSurface(net);
const start = (e: DirectedEdge) => e.road.points[e.i + Number(e.reverse)]!;
const end = (e: DirectedEdge) => e.road.points[e.i + Number(!e.reverse)]!;
const yaw = (e: DirectedEdge) => bearing(start(e), end(e));

test("the play street and 30 zone have paired entry and exit signs on every external arm", () => {
  for (const [way, code, endCode, count] of [
    [10, "325.1", "325.2", 2],
    [11, "274.1", "274.2", 2],
    [12, "274.1", "274.2", 1],
  ] as const) {
    const road = city.roads.find((r) => r.id === way)!;
    assert.equal(road.marked, false);
    assert.equal(road.rules?.maxspeed, way === 10 ? "walk" : "30");
    const signs = traffic.signs.filter((s) => s.candidateWay === way);
    const entry = signs.filter((s) => s.code === code),
      exit = signs.filter((s) => s.code === endCode);
    assert.equal(entry.length, count);
    assert.equal(exit.length, count);
    for (const a of entry) {
      const b = exit.find((s) => s.match!.reverse !== a.match!.reverse)!;
      const opposite = local(
        mapPoint(b),
        mapPoint(a),
        (a.heading! * Math.PI) / 180,
      );
      assert.ok(Math.abs(opposite.ahead) < 0.01 && opposite.right < 0);
      assert.ok(
        road.controls?.some((c) => c.yield && c.reverse === b.match!.reverse),
      );
    }
  }
  const arm = junctions.edge(11, 1)!;
  const junction = junctions.at(11, 1)!;
  assert.equal(junction.kind, "t");
  assert.deepEqual(end(arm), [-75, 60]);
  assert.ok(
    junction.exits.some(
      (e) => junctions.movement(arm, e) === "right" && e.road.id === 12,
    ),
  );
  assert.ok(net.controls.every((c) => distance(c.point, end(arm)) > 20));
  assert.ok(traffic.signs.every((s) => distance(mapPoint(s), end(arm)) > 20));
});

test("a later STOP or yield must not be announced before an intervening side street", () => {
  const cue = (p: Point, yaw: number) =>
    approachControl(net, p, move(p, yaw, 2.14), yaw);
  assert.equal(cue([-225.75, -6], Math.PI), undefined);
  assert.ok(cue([-225.75, 6], Math.PI)?.stop);
  assert.equal(cue([-61, 58.5], -Math.PI / 2), undefined);
  assert.ok(cue([-81, 58.5], -Math.PI / 2)?.giveWay);
  assert.equal(cue([3.3, 46], 0)?.road.id, 1);
});

test("the court's mandatory right turn matches both the road arrow and the directed exit", () => {
  const approach = junctions.edge(12, 1)!;
  const exits = graph.successors(approach);
  assert.equal(exits.length, 1);
  assert.equal(junctions.movement(approach, exits[0]!), "right");
  assert.equal(exits[0]!.road.id, 4);
  assert.ok(
    traffic.signs.some(
      (s) => s.code === "209" && s.candidateWay === 12 && !s.match?.reverse,
    ),
  );
  assert.deepEqual(
    laneArrows(approach.road).map((a) => a.paths),
    [[Math.PI / 2], [Math.PI / 2]],
  );
});

test("the plan opens every street on a legal approach, outside junctions and before its next control", () => {
  assert.equal(streetStart(net, "unknown"), undefined);
  assert.equal(new Set(places.map((p) => p.id)).size, places.length);
  for (const place of places) {
    const s = streetStart(net, place.id)!;
    const edge = junctions.edge(s.way, s.segment, s.reverse)!;
    const lane = lanesFor(edge.road, edge.reverse).at(-1)!;
    const p = move(place.from, yaw(edge), 0, lane.offset);
    assert.ok(paved(p));
    assert.ok(net.nearest(p).gap < -1);
    assert.equal(net.nearest(p).way, edge.road);
    assert.ok(net.junctions.every((q) => distance(q, p) > 10));
    assert.ok(
      net.controls.every(
        (c) => distance(c.point, p) > 8 || Math.cos(yaw(edge) - c.yaw) < 0,
      ),
    );
  }
});

test("every directed edge is reachable from every other, with no dangling lanes or false junctions", () => {
  // Reachability on both the directed graph and its transpose establishes
  // strong connectivity. No turn may depend on an unavailable lane.
  const forward = new Map<DirectedEdge, DirectedEdge[]>(),
    backward = new Map<DirectedEdge, DirectedEdge[]>();
  for (const e of graph.edges) {
    const exits = graph.successors(e);
    const lanes = new Set<number>();
    for (const to of exits) {
      assert.equal(distance(end(e), start(to)), 0);
      const links = laneConnections(junctions, e, to);
      assert.ok(links.length);
      for (const link of links) {
        assert.ok(lanesFor(to.road, to.reverse)[link.to]);
        lanes.add(link.from);
      }
      if (!backward.has(to)) backward.set(to, []);
      backward.get(to)!.push(e);
    }
    assert.equal(lanes.size, lanesFor(e.road, e.reverse).length);
    forward.set(e, exits);
  }
  for (const links of [forward, backward]) {
    const reached = new Set([graph.edges[0]!]);
    for (const e of reached)
      for (const to of links.get(e) ?? []) reached.add(to);
    assert.equal(reached.size, graph.edges.length);
  }
  // An unmodelled crossing in a flat street plan would look connected but
  // have no shared node. Check all segment pairs, including self-crossings.
  for (const [i, s] of net.segments.entries())
    for (const t of net.segments.slice(i + 1)) {
      const a = local(t.a, s.a, s.yaw),
        b = local(t.b, s.a, s.yaw);
      if (Math.abs(a.right - b.right) < 1e-6) continue;
      const u = a.right / (a.right - b.right);
      const v = (a.ahead + u * (b.ahead - a.ahead)) / s.length;
      if (Math.min(u, 1 - u, v, 1 - v) < -1e-5) continue;
      assert.ok(
        [s.road.nodeIds![s.i], s.road.nodeIds![s.i + 1]].some(
          (id) =>
            id === t.road.nodeIds![t.i] || id === t.road.nodeIds![t.i + 1],
        ),
        s.road.name + " × " + t.road.name,
      );
    }
});

test("straight traffic stays on the right, and the vanishing lane joins it before the taper", () => {
  const north = junctions.edge(2, 0)!;
  assert.deepEqual(laneConnections(junctions, junctions.edge(1, 2)!, north), [
    { from: 1, to: 1, source: "arrow" },
  ]);
  const taper = junctions.edge(2, 2)!;
  const links = laneConnections(junctions, junctions.edge(2, 1)!, taper);
  assert.deepEqual(
    links.map((l) => [l.from, l.to]),
    [
      [0, 1],
      [1, 1],
    ],
  );
  for (const reverse of [false, true]) {
    const edge = junctions.edge(2, 2, reverse)!;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const offset =
        lanesFor(edge.road, reverse).at(-1)!.offset + laneShift(edge, f);
      const [x] = move(
        start(edge),
        yaw(edge),
        distance(start(edge), end(edge)) * f,
        offset,
      );
      assert.ok(Math.abs(x - (reverse ? -3.3 * f : 3.3)) < 0.025);
    }
  }
});

test("the alley is enterable only at the two arrow signs and cannot be entered at the no-entry face", () => {
  const alley = city.roads.find((r) => r.id === 9)!;
  const entry = junctions.edge(alley.id, 0)!;
  assert.ok(graph.allows(alley.id));
  assert.equal(graph.allows(alley.id, true), false);
  const incoming = graph.edges.filter((e) =>
    graph.successors(e).includes(entry),
  );
  assert.equal(incoming.length, 2);
  for (const e of incoming) {
    assert.equal(e.road.id, 4);
    const sign = traffic.signs.find(
      (m) => m.code === (e.reverse ? "220-10" : "220"),
    )!;
    assert.equal(sign.match?.segment, e.i);
    assert.equal(sign.match?.reverse, e.reverse);
    assert.equal(junctions.movement(e, entry), e.reverse ? "left" : "right");
  }
  const exit = junctions.edge(alley.id, alley.points.length - 2)!;
  const forbidden = traffic.signs.find((m) => m.code === "267")!;
  assert.ok(
    Math.cos(yaw(exit) - (forbidden.heading! * Math.PI) / 180) < -0.999,
  );
  assert.equal(forbidden.match, undefined);
  assert.equal(graph.successors(exit).length, 2);
  for (const e of graph.edges.filter(
    (e) => e.road.id === 4 && e.to === exit.to,
  ))
    assert.deepEqual(
      graph.successors(e).map((n) => junctions.movement(e, n)),
      ["straight"],
    );
});

test("every lane-associated sign faces its actual directed segment, clear of the driving surface", () => {
  for (const m of traffic.signs) {
    const p = mapPoint(m);
    if (m.code !== "222") assert.ok(net.nearest(p).gap > 0.49, m.id);
    if (!m.match) {
      assert.ok(m.code === "239" || m.code === "267" || m.code === "237");
      continue;
    }
    const edge = junctions.edge(
      m.candidateWay!,
      m.match.segment!,
      m.match.reverse!,
    )!;
    assert.ok(
      edge && Math.cos(yaw(edge) - (m.heading! * Math.PI) / 180) > 0.999,
      m.id,
    );
    assert.deepEqual(
      m.match.lanes,
      lanesFor(edge.road, edge.reverse).map((l) => l.index),
    );
    const { ahead, right } = local(p, start(edge), yaw(edge));
    assert.ok(
      ahead >= -0.001 && ahead <= distance(start(edge), end(edge)) + 0.001,
      m.id,
    );
    assert.ok(Math.abs(right - m.offset!) < 0.001);
  }
  for (const c of net.controls) {
    for (const a of laneArrows(c.road))
      if (Math.cos(a.yaw - c.yaw) > 0.99)
        assert.ok(local(a.point, c.point, c.yaw).ahead <= -8.99);
  }
});

// Check the triangles the browser actually draws. Filter first by bounding
// box to keep thousands of paint and turning samples inexpensive.
const triangles = Array.from({ length: asphalt.length / 9 }, (_, i) => {
  const a = asphalt.slice(i * 9, i * 9 + 9);
  const [x, y, z] = [a[0]!, a[3]!, a[6]!],
    [u, v, w] = [a[2]!, a[5]!, a[8]!];
  return {
    x,
    u,
    dx: y - x,
    dy: v - u,
    ex: z - x,
    ey: w - u,
    minX: Math.min(x, y, z),
    minZ: Math.min(u, v, w),
    maxX: Math.max(x, y, z),
    maxZ: Math.max(u, v, w),
  };
});
function paved([x, z]: Point) {
  return triangles.some((t) => {
    if (
      x < t.minX - 1e-5 ||
      x > t.maxX + 1e-5 ||
      z < t.minZ - 1e-5 ||
      z > t.maxZ + 1e-5
    )
      return false;
    const det = t.dx * t.ey - t.dy * t.ex;
    if (Math.abs(det) < 1e-9) return false;
    const a = ((x - t.x) * t.ey - (z - t.u) * t.ex) / det;
    const b = ((z - t.u) * t.dx - (x - t.x) * t.dy) / det;
    return a >= -1e-5 && b >= -1e-5 && a + b <= 1.00001;
  });
}

test("all arrowheads, stopping lines and zebra stripes sit on the mesh", () => {
  const paint = practiceMarkings(net, traffic);
  for (let i = 0; i < paint.length; i += 3) {
    const point: Point = [paint[i]!, paint[i + 2]!];
    assert.ok(paved(point), "paint off road at " + point);
  }
});

test("every permitted left and right turn has a continuous paved arc between the correct lane centres", () => {
  let turns = 0;
  for (const from of graph.edges)
    for (const to of graph.successors(from)) {
      const action = junctions.movement(from, to);
      if (action !== "right" && action !== "left") continue;
      for (const link of laneConnections(junctions, from, to)) {
        const a = lanesFor(from.road, from.reverse)[link.from]!,
          b = lanesFor(to.road, to.reverse)[link.to]!;
        const pivot = move(
          move(end(from), yaw(from), 0, a.offset),
          yaw(to),
          0,
          b.offset,
        );
        const right = action === "right",
          sign = right ? 1 : -1,
          r = right ? 5.5 : 8;
        const center = move(pivot, yaw(from), -r, sign * r);
        for (let deg = 0; deg <= 90; deg += 2) {
          const angle = yaw(from) + (deg * sign * Math.PI) / 180;
          for (const lateral of [-0.9, 0, 0.9]) {
            const p = move(center, angle, 0, -sign * r + lateral);
            assert.ok(
              paved(p),
              from.road.name + " " + action + " " + to.road.name + " at " + p,
            );
            if (!lateral) assert.ok(net.nearest(p).gap < 0.45);
          }
        }
        turns++;
      }
    }
  // Three crosses, nine ordinary Ts and two one-way Ts. The court
  // cannot turn left onto the ring road.
  assert.equal(turns, 3 * 8 + 9 * 4 + 2 * 2 - 1);
});

test("all three entry and exit curves meet the same circulating lane outside the central island", () => {
  const ring = junctions.rings[0]!;
  const center: Point = [116, 0];
  const radius = 13,
    bend = 6;
  for (const [entering, edges] of [
    [true, ring.entrances],
    [false, ring.exits],
  ] as const) {
    assert.equal(edges.length, 3);
    for (const e of edges) {
      // From the ring centre look radially out, then offset towards the
      // approach or exit. The two circles meet at their common tangent.
      const towards = entering ? start(e) : end(e);
      const yawOut = bearing(center, towards);
      const side = entering ? -1 : 1;
      const offset = lanesFor(e.road, e.reverse)[0]!.offset;
      const lateral = bend + offset;
      const along = Math.sqrt((radius + bend) ** 2 - lateral ** 2);
      const turnCenter = move(center, yawOut, along, side * lateral);
      const a = Math.acos(lateral / (radius + bend));
      for (let i = 0; i <= 30; i++) {
        const theta = yawOut - side * (Math.PI / 2 + (a * i) / 30);
        for (const d of [-0.9, 0, 0.9]) {
          const p = move(turnCenter, theta, bend + d);
          assert.ok(paved(p), e.road.name + " at " + p);
          assert.ok(distance(p, center) > radius - 1);
          if (!d) assert.ok(net.nearest(p).gap < 0.45);
        }
      }
    }
  }
});
