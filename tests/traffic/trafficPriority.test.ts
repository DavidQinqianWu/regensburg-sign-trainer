import assert from "node:assert/strict";
import test from "node:test";
import { lanesFor } from "#core/algorithms/roads/lanes.ts";
import {
  bearing,
  distance,
  local,
  move,
} from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { footprint, overlaps } from "#core/algorithms/traffic/trafficFootprint.ts";
import { end, start } from "#core/algorithms/traffic/trafficRoute.ts";
import {
  createTrafficSimulation,
  type Actor,
} from "#core/algorithms/traffic/trafficSimulation.ts";
import { controls, cycle, model } from "../fixtures/cityDrive.ts";

const edges = model.graph.edges;
const ring = model.junctions.rings[0]!;
const simulation = (seed: number, density = 1) =>
  createTrafficSimulation(model, controls, cycle, { seed, density });

// Exercise every signed side arm on the practice map. The observer first
// activates the queue, then occupies the priority lane and finally clears it.
test("every STOP and yield approach waits behind the line and resumes after cross traffic", () => {
  let checked = 0;
  for (const approach of edges) {
    const { road, reverse } = approach;
    const bar = road.controls?.find(
      (c) =>
        c.node === approach.from &&
        c.reverse === reverse &&
        (c.stop || c.yield),
    );
    if (!bar || ring.entrances.includes(approach)) continue;
    const currentEdge = edges.find(
      (e) => e.to === approach.from && e.road === road && e.reverse === reverse,
    )!;
    const center = end(approach),
      line = start(approach),
      yaw = bearing(line, center);
    const cross = edges.find(
      (e) =>
        e.to === approach.to &&
        Math.abs(Math.cos(bearing(start(e), center) - yaw)) < 0.7,
    )!;
    const across = bearing(start(cross), center);
    const name = road.name + " → " + cross.road.name;
    const offset = lanesFor(road, reverse).at(-1)!.offset;
    const p = move(center, yaw, -31, offset);
    const sim = simulation(1);
    sim.step(0, { p, yaw, currentEdge, time: 0, speed: 0 });
    // The Garden Street exercise uses a background arrival from School Road.
    const queue = sim.actors
      .filter((a) => {
        const q = local(a.p, line, yaw);
        return (
          a.kind === "car" &&
          Math.abs(q.right - offset) < 0.1 &&
          q.ahead < 0 &&
          Math.cos(a.yaw - yaw) > 0.95
        );
      })
      .sort((a, b) => distance(a.p, line) - distance(b.p, line));
    const first = queue[0];
    assert.ok(first, name);
    let waited = false,
      entered = false,
      cleared = false;
    for (let i = 1; i <= 30 * 45; i++) {
      const time = i / 30;
      sim.step(
        1 / 30,
        time < 10
          ? { p: move(center, across, 0, 1.75), yaw: across, speed: 0, time }
          : { p, yaw, speed: 0, time },
      );
      const a: Actor | undefined = sim.actors.find(
        (other) => other.id === first.id,
      );
      assert.ok(a, name);
      const gap = local(line, a.p, yaw).ahead - footprint[a.kind].length / 2;
      if (time < 10) assert.ok(gap >= 0.37, name);
      if (a.speed === 0 && Math.abs(gap - 0.55) < 0.05) waited = true;
      if (gap < 0) entered = true;
      if (entered && distance(a.p, center) > 13) {
        cleared = true;
        break;
      }
    }
    assert.ok(waited && cleared, name);
    checked++;
  }
  assert.equal(checked, 13);
});

test("each entrance yields to a player coming around the ring, including across the lap boundary", () => {
  assert.equal(ring.entrances.length, 3);
  for (const entry of ring.entrances) {
    const sim = simulation(7);
    const currentEdge = edges.find(
      (e) =>
        e.to === entry.from &&
        e.road === entry.road &&
        e.reverse === entry.reverse,
    )!;
    const center = end(entry),
      yaw = bearing(start(entry), center);
    sim.step(0, {
      p: move(center, yaw, -32, 1.75),
      yaw,
      currentEdge,
      speed: 0,
      time: 0,
    });
    const id = sim.actors[0]!.id;
    const loop = model.roads.find((r) => r.roundabout)!;
    const step = distance(loop.points[0]!, loop.points[1]!);
    const count = loop.points.length - 1;
    const merge = loop.nodeIds!.indexOf(entry.to);
    let joined = false;
    for (let frame = 1; frame <= 60 * 11; frame++) {
      const time = frame / 60;
      const along = time * 6 - 35;
      const at = (merge + along / step + count) % count;
      const i = Math.floor(at);
      const edge = model.junctions.edge(loop.id, i)!;
      const heading = bearing(start(edge), end(edge));
      sim.step(1 / 60, {
        p: move(start(edge), heading, (at - i) * step),
        yaw: heading,
        currentEdge: edge,
        speed: 6,
        time,
      });
      const car = sim.actors.find((a) => a.id === id)!;
      const gap =
        local(start(entry), car.p, yaw).ahead - footprint.car.length / 2;
      if (along < 3) assert.ok(gap >= 0.37, entry.road.name);
      if (gap < -5) joined = true;
    }
    assert.deepEqual(sim.events, []);
    assert.ok(joined);
  }
});

test("vehicles from three ring arms all move through without waiting for the other queues first", () => {
  const sim = simulation(2, 3);
  const ego = {
    p: [117.75, 53] as Point,
    yaw: 0,
    speed: 0,
    currentEdge: model.junctions.edge(4, 62),
  };
  sim.step(0, { ...ego, time: 0 });
  const approaching = sim.actors.filter(
    (a) =>
      a.kind === "car" &&
      ((Math.abs(a.p[1] - 1.75) < 0.1 && a.p[0] > 65 && a.p[0] < 96) ||
        (Math.abs(a.p[0] - 114.25) < 0.1 && a.p[1] < -20) ||
        (Math.abs(a.p[0] - 117.75) < 0.1 && a.p[1] > 20 && a.p[1] < 53)),
  );
  const pending = new Set(approaching.map((a) => a.id));
  assert.ok(pending.size >= 3);
  for (let i = 1; i <= 30 * 26; i++) {
    sim.step(1 / 30, { ...ego, time: i / 30 });
    const near = sim.actors.filter((a) => distance(a.p, [116, 0]) < 21);
    for (const [j, a] of near.entries()) {
      if (a.indicator === 1) pending.delete(a.id);
      for (const b of near.slice(0, j))
        assert.ok(!overlaps(a, footprint[a.kind], b));
    }
  }
  assert.equal(pending.size, 0);
});

test("a queue beyond the last diversion keeps moving past the end of its first route", () => {
  const sim = simulation(3, 3);
  const ego = {
    p: [20, -114.25] as Point,
    yaw: Math.PI / 2,
    speed: 0,
    currentEdge: model.junctions.edge(4, 15, true),
  };
  sim.step(0, { ...ego, time: 0 });
  const queue = sim.actors.slice(0, 3);
  assert.ok(queue.every((a) => a.kind === "car"));
  const pending = new Set(queue.map((a) => a.id));
  for (let i = 1; i <= 30 * 45; i++) {
    sim.step(1 / 30, { ...ego, time: i / 30 });
    for (const car of sim.actors)
      if (car.p[0] < 98 && Math.abs(car.p[1] + 1.75) < 0.1)
        pending.delete(car.id);
  }
  assert.equal(pending.size, 0);
});

test("at the unsigned T the eastbound computer car yields to the turning car on its right", () => {
  const sim = simulation(1);
  const yaw = Math.PI / 2;
  sim.step(0, {
    p: [-147, 61.75],
    yaw,
    speed: 0,
    time: 0,
    currentEdge: model.junctions.edge(7, 30),
  });
  const through = sim.actors.find(
    (a) => Math.abs(a.p[1] - 61.75) < 0.1 && a.p[0] < -126 && a.yaw > 1,
  )!;
  let waited = false,
    cleared = false,
    active = false;
  for (let i = 1; i <= 30 * 35; i++) {
    const time = i / 30;
    const before = sim.actors.find((a) => a.id === through.id)!;
    if (before.p[0] > -98) active = true;
    // Follow the through vehicle onto Garden Street. This activates the
    // northbound left turn from the court.
    sim.step(
      1 / 30,
      active
        ? {
            p: [-106, 61.5],
            yaw,
            time,
            speed: 0,
            currentEdge: model.junctions.edge(11, 1),
          }
        : { p: [-147, 70], yaw, speed: 0, time },
    );
    if (!active) continue;
    const car = sim.actors.find((a) => a.id === through.id)!;
    const turning = sim.actors.find(
      (a) =>
        a.indicator === -1 &&
        a.p[0] > -81 &&
        a.p[0] < -70 &&
        a.p[1] > 58 &&
        a.p[1] < 75,
    );
    if (turning && turning.p[1] > 61.5) {
      assert.ok(car.p[0] + footprint.car.length / 2 <= -78);
      if (car.speed === 0) waited = true;
    }
    if (car.p[0] > -68) {
      cleared = true;
      break;
    }
  }
  assert.ok(waited && cleared);
});

test("the northbound driver at the same unsigned T in turn yields to the westbound priority lane", () => {
  const sim = simulation(1);
  sim.step(0, {
    p: [-104, 61.5],
    yaw: Math.PI / 2,
    speed: 0,
    time: 0,
    currentEdge: model.junctions.edge(11, 1),
  });
  const id = sim.actors.find(
    (a) => Math.abs(a.p[0] + 73.5) < 0.1 && a.p[1] > 62,
  )!.id;
  for (let i = 1; i <= 30 * 12; i++) {
    const time = i / 30;
    sim.step(1 / 30, {
      p: [-34 - 6 * time, 58.5],
      yaw: -Math.PI / 2,
      speed: 6,
      time,
    });
    const car = sim.actors.find((a) => a.id === id)!;
    if (time >= 6 && time < 7) assert.ok(car.speed === 0 && car.p[1] > 65);
    if (time === 12) assert.ok(car.p[0] < -80);
  }
  assert.deepEqual(sim.events, []);
});

test("through traffic keeps a blocked T clear and moves once the downstream queue drains", () => {
  const sim = simulation(2, 3);
  const ego = {
    p: [14, -114.25] as Point,
    yaw: Math.PI / 2,
    speed: 0,
    currentEdge: model.junctions.edge(4, 15, true),
  };
  for (let i = 0; i <= 30 * 20; i++)
    sim.step(i ? 1 / 30 : 0, { ...ego, time: i / 30 });
  const waiting = sim.actors.find(
    (a) => Math.abs(a.p[1] + 114.25) < 0.1 && Math.abs(a.p[0] + 6) < 0.2,
  );
  assert.ok(waiting && waiting.speed === 0);
  assert.ok(!sim.actors.some((a) => distance(a.p, [1.65, -116]) < 5));
  for (let i = 1; i <= 30 * 10; i++)
    sim.step(1 / 30, {
      ...ego,
      p: [14 + i / 3, -114.25],
      speed: 10,
      time: 20 + i / 30,
    });
  assert.ok(sim.actors.find((a) => a.id === waiting.id)!.p[0] > 10);
});

test("the computer queue on each of the four signal approaches only starts crossing on its own green", () => {
  const seen = new Set<number>();
  for (const group of controls.groups) {
    const edge = group.edge;
    const lane = lanesFor(edge.road, edge.reverse).at(-1)!;
    if (!group.lanes.includes(lane.index)) continue;
    const sim = simulation(0);
    const p = move(end(edge), group.yaw, -30, lane.offset);
    const ego = { p, yaw: group.yaw, speed: 0 };
    sim.step(0, { ...ego, time: 0, currentEdge: edge });
    const id = sim.actors[0]!.id;
    let waited = false,
      entered = false;
    for (let i = 1; i <= 30 * 70; i++) {
      const time = i / 30;
      sim.step(1 / 30, { ...ego, time });
      const a = sim.actors.find((a) => a.id === id)!;
      const gap =
        local(end(edge), a.p, group.yaw).ahead - footprint[a.kind].length / 2;
      if (a.speed === 0 && gap < 0.6) waited = true;
      if (gap < 0.54) {
        assert.equal(
          cycle.forControl(
            group.node,
            edge.road.id,
            group.yaw,
            time,
            lane.index,
          ),
          2,
        );
        entered = true;
        break;
      }
    }
    assert.ok(waited && entered, edge.road.name);
    seen.add(group.node);
  }
  assert.equal(seen.size, 4);
});

test("the red-light queue on Hongqiao Road cannot grow back into the ring", () => {
  const sim = simulation(0, 3);
  const ego = {
    p: [114.25, -53] as Point,
    yaw: Math.PI,
    speed: 0,
    currentEdge: model.junctions.edge(4, 1, true),
    time: 0,
  };
  sim.step(0, ego);
  // Watch from beside the approach, leaving the full lane available.
  ego.p = [105.25, -53];
  let queued = false;
  const exited = new Set<number>();
  for (let i = 1; i <= 60 * 105; i++) {
    ego.time += 1 / 60;
    sim.step(1 / 60, ego);
    for (const a of sim.actors) {
      if (a.kind !== "car" || a.p[1] >= 0) continue;
      if (distance(a.p, [103, 0]) < 5)
        assert.ok(a.speed > 0, `stopped in the ring at ${ego.time}`);
      if (
        Math.abs(a.p[1] + 1.75) < 0.1 &&
        a.p[0] > 75 &&
        a.p[0] < 96 &&
        a.speed === 0
      )
        queued = true;
      if (queued && a.p[0] < 100 && a.p[0] > 96 && a.indicator === 1)
        exited.add(a.id);
    }
  }
  assert.ok(queued && exited.size >= 2);
});
