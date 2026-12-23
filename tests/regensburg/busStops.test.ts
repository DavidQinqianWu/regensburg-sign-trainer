import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drivingInput, DrivingSession } from "#core/algorithms/driving/drivingSession.ts";
import { distance } from "#core/algorithms/roads/geometry.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { footprint } from "#core/algorithms/traffic/trafficFootprint.ts";
import { createTrafficSimulation, type Actor } from "#core/algorithms/traffic/trafficSimulation.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { createNamePlan } from "#core/regensburg/nameSigns.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const { busStops } = createNamePlan(map, JSON.parse(readFileSync("public/surroundings.json", "utf8")));
const { net, model } = map;
const controls = buildControlGroups(model, map.traffic, true);
const cycle = createSignalCycle(controls, 1, undefined, true);

const signs = busStops.map((s) => {
  const { points } = net.roads.find((r) => r.id === s.way)!;
  const [a, b] = [points[s.segment]!, points[s.segment + 1]!];
  const f = s.along / (distance(a, b) || 1);
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] as Actor["p"];
});

test("most mapped bus stops have a place where a bus can halt", () => {
  assert.ok(busStops.length > 500, String(busStops.length));
  for (const s of busStops) assert.ok(net.segments.some((q) => q.road.id === s.way && q.i === s.segment), s.name);
});

test("buses call at their stops: right signal, a halt at the sign, left signal", () => {
  let halts = 0,
    seen = 0;
  const idle = drivingInput(new Set());
  const places = busStops.filter((s, k) => k % 25 === 0 && model.graph.allows(s.way));
  for (const [k, stop] of places.entries()) {
    const segment = net.segments.find((q) => q.road.id === stop.way && q.i === stop.segment)!;
    const session = new DrivingSession(net, undefined, true, model.junctions);
    // Wait on the other side, out of the way of the bus.
    session.spawn(segment, Math.min(2, segment.length / 2), !stop.reverse);
    const sim = createTrafficSimulation(model, controls, cycle, { density: 2, seed: k, open: { height: net.height, paved: net.paved, stops: busStops } });
    const state = new Map<number, { signals: number[]; stood: number; p: Actor["p"]; at: number }>();
    session.advance(0, idle);
    for (let t = 0; t < 20 * 45; t++) {
      session.advance(1 / 20, idle);
      sim.step(1 / 20, session);
      for (const a of sim.actors) {
        if (a.kind !== "bus") continue;
        let s = state.get(a.id);
        if (!s) {
          state.set(a.id, (s = { signals: [], stood: 0, p: [...a.p], at: a.at }));
          seen++;
        }
        assert.ok(distance(s.p, a.p) < 1.2, "a bus jumps " + distance(s.p, a.p));
        s.p = [...a.p];
        if (s.signals.at(-1) !== a.indicator) s.signals.push(a.indicator);
        if (a.atStop) {
          s.stood += 1 / 20;
          assert.ok(a.speed < 0.06);
          const nose: Actor["p"] = [a.p[0] + (Math.sin(a.yaw) * footprint.bus.length) / 2, a.p[1] - (Math.cos(a.yaw) * footprint.bus.length) / 2];
          const near = signs.some((q) => distance(q, nose) < 8);
          assert.ok(near);
        } else if (s.stood) {
          assert.ok(s.stood > 10 && s.stood < 40, String(s.stood));
          assert.match(s.signals.join(), /1,-1/);
          halts++;
          s.stood = 0;
        }
      }
    }
  }
  assert.ok(halts >= 6, halts + " halts by " + seen + " buses from " + places.length);
});
