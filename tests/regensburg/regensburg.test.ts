import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { DrivingSession, drivingInput } from "#core/algorithms/driving/drivingSession.ts";
import { distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { roadGuide } from "#core/regensburg/guide.ts";
import { customPlace, places, placeStart } from "#core/regensburg/places.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { refugeConflicts } from "#core/regensburg/refugeCheck.ts";
import { busLanes } from "#core/regensburg/roadside.ts";
import { carLanes, lanesFor } from "#core/algorithms/roads/lanes.ts";
import { corridor } from "#core/algorithms/traffic/trafficRoute.ts";
import type { Road } from "#core/data/roads.ts";
import type { PlacedSign } from "#core/regensburg/signPlan.ts";
import { waterLevel } from "#core/regensburg/terrain.ts";
import { keepMedians } from "#core/regensburg/roads.ts";

const map = openRegensburg(
  JSON.parse(readFileSync("public/regensburg.json", "utf8")),
);
const { net, model, traffic, city } = map;
const controls = buildControlGroups(model, traffic, true);
const cycle = createSignalCycle(controls, 0, undefined, true);
const signs = traffic.signs as PlacedSign[];

test("road geometry is the unchanged OSM geometry apart from added waiting lines", () => {
  const source = JSON.parse(readFileSync("public/city.json", "utf8"));
  const south = JSON.parse(readFileSync("public/south.json", "utf8"));
  const original = new Map<number, { points: [number, number][]; nodeIds: number[] }>(
    [...south.city.roads, ...source.roads].map((r: { id: number; points: [number, number][]; nodeIds: number[] }) => [r.id, r]),
  );
  assert.ok(city.roads.length > 6000);
  for (const road of city.roads) {
    const from = original.get(road.id)!;
    const kept = road.nodeIds!.flatMap((n, i) => (n > 0 ? [i] : []));
    assert.deepEqual(kept.map((i) => road.nodeIds![i]), from.nodeIds);
    for (const [k, i] of kept.entries())
      assert.ok(distance(road.points[i]!, from.points[k]!) < 0.02, "way " + road.id);
  }
});

test("every sign names its origin and inferred signs state their basis", () => {
  for (const s of signs) {
    assert.ok(["photo", "osm", "inferred"].includes(s.origin));
    assert.ok(s.basis);
    assert.equal(s.id.startsWith("ai-"), s.origin === "inferred" && !s.id.startsWith("line-"), s.id);
  }
  assert.ok(signs.filter((s) => s.origin === "photo").length > 4000);
});

test("a road that yields never carries a priority sign from a photo at the same junction", () => {
  for (const c of net.controls) {
    if (!c.giveWay || c.implicit) continue;
    const near = signs.filter(
      (s) =>
        s.origin === "photo" &&
        s.code === "306" &&
        s.candidateWay === c.road.id &&
        s.match?.reverse === c.road.controls!.find((k) => k.node === c.node)!.reverse &&
        distance(mapPoint(s), c.point) < 6,
    );
    assert.deepEqual(near.map((s) => s.id), []);
  }
});

test("bridges clear the roads below and no street runs under water", () => {
  for (const road of city.roads) {
    if (road.bridge || road.tunnel) continue;
    for (const p of road.points) {
      const level = waterLevel(map.terrain, p);
      if (level !== undefined) assert.ok(net.height(p, road) > level - 0.2, "way " + road.id);
    }
  }
});

test("signal cycles stay short and never release crossing streams together", () => {
  assert.ok(cycle.plans.length > 150);
  for (const plan of cycle.plans) {
    assert.ok(plan.period <= 16 * 7);
    const motors = plan.slots.filter((s) => s.mode === "motor");
    for (let t = 0; t < plan.period; t += 2) {
      const green = motors.filter((s) => cycle.phase(s.groups[0]!, t) === 2);
      assert.ok(green.length <= 1);
    }
  }
});

test("each start faces a legal direction and its surroundings have a finite road surface", () => {
  for (const { id } of places) {
    const start = placeStart(net, id)!;
    assert.ok(model.graph.allows(start.way, start.reverse), id);
    const s = net.segments.find((s) => s.road.id === start.way && s.i === start.segment)!;
    const tile = map.mesher.build(Math.floor(s.a[0] / tileSize), Math.floor(s.a[1] / tileSize));
    assert.ok(tile.layers.asphalt.length + tile.layers.shared.length > 0, id);
    for (const layer of Object.values(tile.layers)) assert.ok(layer.every(Number.isFinite));
  }
  const id = customPlace(253066923, 0, 12, false);
  assert.deepEqual(placeStart(net, id), { way: 253066923, reverse: false, segment: 0, at: 12 });
  assert.equal(placeStart(net, "w1.2.3"), undefined);
});

test("traffic moves without jumps in town, at the roundabout and on the motorway", () => {
  const guide = roadGuide(model);
  for (const id of ["odessa", "roundabout", "a3"]) {
    const start = placeStart(net, id)!;
    const session = new DrivingSession(net, undefined, true, model.junctions);
    session.spawn(
      net.segments.find((s) => s.road.id === start.way && s.i === start.segment)!,
      start.at,
      start.reverse,
    );
    const examiner = createExaminer(session, controls, cycle, { scoreSpeed: true, limitAt: map.scoredLimit });
    const sim = createTrafficSimulation(model, controls, cycle, { density: 2, seed: 5, open: { height: net.height } });
    const last = new Map<number, { p: [number, number]; y?: number }>();
    const idle = new Set<string>();
    let travelled = 0;
    session.advance(0, drivingInput(idle));
    sim.step(0, session);
    assert.ok(guide(session.p, session.currentEdge, 120).path.length > 1);
    for (let i = 0; i < 20 * 30; i++) {
      session.advance(1 / 30, drivingInput(idle));
      sim.step(1 / 30, session);
      examiner.step(idle, sim, "");
      for (const a of sim.actors as { id: number; p: [number, number]; y?: number }[]) {
        const before = last.get(a.id);
        if (before) {
          const d = distance(before.p, a.p);
          travelled += d;
          assert.ok(d < 2.5, id);
          if (a.y !== undefined && before.y !== undefined) assert.ok(Math.abs(a.y - before.y) < 0.6, id);
        }
        last.set(a.id, a);
      }
    }
    assert.ok(travelled > 150, id + " " + travelled);
  }
});

test("bus lanes follow the tagged order and ignore cycle lanes in the list", () => {
  const road = (lanes: number, forward: number, oneway: boolean) =>
    ({ lanes, forward, profile: { directionSource: oneway ? "oneway" : "directional" } }) as Road;
  const cases: [Road, Record<string, string>, Road["busLanes"]][] = [
    [road(3, 3, true), { "psv:lanes": "yes|yes|designated" }, { forward: [2] }],
    [road(3, 3, true), { "access:lanes": "yes|yes|bus;taxi" }, { forward: [2] }],
    [road(2, 2, true), { "bicycle:lanes": "no|designated|no", "bus:lanes": "yes|no|designated", "vehicle:lanes": "yes|no|yes" }, { forward: [1] }],
    [road(5, 2, false), { "bus:lanes:backward": "no|no|designated" }, { backward: [2] }],
    // Without a direction the list does not say which side the bus lane is on.
    [road(2, 1, false), { "psv:lanes": "yes|designated" }, undefined],
    [road(1, 1, true), { "bus:lanes": "designated" }, undefined],
  ];
  for (const [r, tags, expected] of cases) assert.deepEqual(busLanes(r, tags), expected);
  const all = city.roads.filter((r) => r.busLanes);
  assert.ok(all.length > 80);
  for (const r of all)
    for (const reverse of [false, true])
      if (r.busLanes![reverse ? "backward" : "forward"]) {
        const open = carLanes(r, reverse);
        assert.ok(open.length && open.length < lanesFor(r, reverse).length, "way " + r.id);
      }
});

test("cars pass refuge islands and stay out of bus lanes", () => {
  const { checked, conflicts } = refugeConflicts(map);
  assert.ok(checked > 2000);
  assert.deepEqual(conflicts, []);
  for (const edge of model.graph.edges) {
    const { road, reverse } = edge;
    if (!road.busLanes) continue;
    for (const lane of carLanes(road, reverse))
      for (const l of corridor(model, edge, 0, lane.index)) {
        const lanes = lanesFor(l.edge.road, l.edge.reverse);
        assert.ok(!lanes[l.lane]!.bus, "way " + l.edge.road.id);
      }
  }
});

test("driving over a refuge island neither ends the run nor counts as an error", () => {
  const road = city.roads.find((r) => r.id === 143476032)!;
  const p = road.refuges![0]!.p;
  const i = road.points.findIndex((q) => distance(q, p) < 0.02);
  const s = net.segments.find((s) => s.road === road && s.i === i - 1)!;
  const session = new DrivingSession(net, undefined, true, model.junctions);
  session.spawn(s, s.length - 9);
  session.p = [s.b[0] - Math.sin(s.yaw) * 9, s.b[1] + Math.cos(s.yaw) * 9];
  for (let t = 0; t < 150; t++) session.advance(1 / 30, { up: true, down: false, brake: false, steering: 0.001 });
  assert.ok(session.travel > 12);
  assert.equal(session.finished, false);
  assert.deepEqual(session.errors, []);
});

test("separate paths keep off the carriageway except where they cross it", () => {
  assert.ok(map.city.paths!.length > 5000);
  let on = 0,
    all = 0;
  for (const path of map.city.paths!)
    for (let i = 1; i < path.points.length; i++) {
      const [a, b] = [path.points[i - 1]!, path.points[i]!];
      const [ux, uz] = [(b[0] - a[0]) / (distance(a, b) || 1), (b[1] - a[1]) / (distance(a, b) || 1)];
      const p: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      all++;
      const y = map.surface.ground(p);
      if (map.surface.near(...p).some((s) => {
        const along = (p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz;
        const across = Math.abs((p[0] - s.x) * -s.uz + (p[1] - s.z) * s.ux);
        return along > 0 && along < s.length && across < s.half - 0.3 && across > s.half * 0.5 && Math.abs(s.ux * ux + s.uz * uz) > 0.95 && Math.abs(s.heights[0]! - y) < 2;
      })) on++;
    }
  assert.ok(on / all < 0.01, on + " of " + all);
});

test("a long stretch in a bus lane is a mistake, once", () => {
  const road = city.roads.find((r) => r.id === 48854465)!;
  const s = net.segments.filter((s) => s.road === road).sort((a, b) => b.length - a.length)[0]!;
  const run = (bus: boolean) => {
    const session = new DrivingSession(net, undefined, true, model.junctions);
    session.spawn(s, 2);
    if (bus) {
      const lane = lanesFor(road).at(-1)!;
      session.p = [s.a[0] + Math.sin(s.yaw) * 2 + Math.cos(s.yaw) * lane.offset, s.a[1] - Math.cos(s.yaw) * 2 + Math.sin(s.yaw) * lane.offset];
    }
    const examiner = createExaminer(session, controls, cycle, { scoreSpeed: false });
    const sim = createTrafficSimulation(model, controls, cycle, { density: 0, seed: 1, open: { height: net.height } });
    const keys = new Set(["ArrowUp"]);
    for (let t = 0; t < 30 * 12 && session.travel < Math.min(60, s.length - 6); t++) {
      session.advance(1 / 30, drivingInput(keys));
      sim.step(1 / 30, session);
      examiner.step(keys, sim, "");
    }
    return examiner.findings.filter((f) => f.message.includes("公交")).length;
  };
  assert.ok(s.length > 45);
  assert.deepEqual([run(false), run(true)], [0, 1]);
});

test("cyclists ride along mapped cycle paths without jumps", () => {
  let riders = 0,
    ridden = 0;
  const roads = city.roads.filter((r) => r.cyclePath?.right !== undefined && r.trafficSource);
  const starts = roads.flatMap((road) => net.segments.filter((s) => s.road === road && s.length > 70 && model.graph.allows(road.id)));
  for (const [k, s] of starts.slice(0, 24).entries()) {
    const session = new DrivingSession(net, undefined, true, model.junctions);
    session.spawn(s, 3);
    const sim = createTrafficSimulation(model, controls, cycle, { density: 2, seed: k, open: { height: net.height, paved: net.paved } });
    session.advance(0, drivingInput(new Set()));
    let last: { id: number; p: [number, number] } | undefined;
    for (let t = 0; t < 30 * 12; t++) {
      session.advance(1 / 30, drivingInput(new Set()));
      sim.step(1 / 30, session);
      const bike = sim.actors.find((a) => a.kind === "bicycle") as typeof last;
      if (bike && last?.id === bike.id) {
        const d = distance(bike.p, last.p);
        assert.ok(d < 0.6, "way " + s.road.id + " " + d);
        ridden += d;
      } else if (bike) riders++;
      last = bike && { id: bike.id, p: [...bike.p] };
    }
  }
  assert.ok(riders >= 8 && ridden > 200, riders + " riders, " + ridden + " m");
});

test("a guessed width leaves the median between two carriageways", () => {
  const carriageway = (id: number, x: number, down: boolean, lanes = 2): Road => ({
    id,
    kind: "secondary",
    name: "Allee",
    lanes,
    forward: lanes,
    points: down ? [[x, 0], [x, 100]] : [[x, 100], [x, 0]],
    nodeIds: [id * 10, id * 10 + 1],
    profile: { countSource: "lanes", directionSource: "oneway", widthSource: "default", width: 3.6 * lanes, sides: [] },
  } as unknown as Road);
  const close = keepMedians([carriageway(1, 0, true), carriageway(2, 7.5, false)]);
  for (const width of close.values()) assert.ok(Math.abs(width - 6.5) < 0.05, String(width));
  assert.equal(close.size, 2);
  // A lane stays usable even where the two lines nearly touch.
  assert.deepEqual([...keepMedians([carriageway(1, 0, true), carriageway(2, 4, false)]).values()], [5.8, 5.8]);
  assert.equal(keepMedians([carriageway(1, 0, true), carriageway(2, 12, false)]).size, 0);
  // Two lanes in the same direction are not a pair.
  assert.equal(keepMedians([carriageway(1, 0, true), carriageway(2, 7.5, true)]).size, 0);
});
