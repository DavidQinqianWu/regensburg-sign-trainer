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
import type { PlacedSign } from "#core/regensburg/signPlan.ts";
import { waterLevel } from "#core/regensburg/terrain.ts";

const map = openRegensburg(
  JSON.parse(readFileSync("public/regensburg.json", "utf8")),
);
const { net, model, traffic, city } = map;
const controls = buildControlGroups(model, traffic, true);
const cycle = createSignalCycle(controls, 0, undefined, true);
const signs = traffic.signs as PlacedSign[];

test("road geometry is the unchanged OSM geometry apart from added waiting lines", () => {
  const source = JSON.parse(readFileSync("public/city.json", "utf8"));
  const original = new Map<number, { points: [number, number][]; nodeIds: number[] }>(
    source.roads.map((r: { id: number }) => [r.id, r]),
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
    assert.equal(examiner.collision, undefined, id);
  }
});
