import assert from "node:assert/strict";
import test from "node:test";
import { Scene } from "three";
import { streetStart } from "#core/practice/cityStreets.ts";
import { distance, local, move } from "#core/algorithms/roads/geometry.ts";
import {
  footprint,
  driver,
  touchesDriver,
} from "#core/algorithms/traffic/trafficFootprint.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import { createTrafficModels } from "#web/rendering/trafficModels.ts";
import {
  cityDrive,
  model,
  cycle,
  controls,
  net,
} from "../fixtures/cityDrive.ts";

function drive(street: string, seed = 0, density = 1) {
  const { session, tick } = cityDrive();
  const start = streetStart(net, street)!;
  const segment = net.segments.find(
    (s) => s.road.id === start.way && s.i === start.segment,
  )!;
  session.spawn(segment, start.at, start.reverse);
  tick(new Set(), 0);
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed,
    density,
  });
  sim.step(0, session);
  function step() {
    session.time += 1 / 30;
    sim.step(1 / 30, session);
  }
  return { sim, session, step };
}

test("practice routes render the three large vehicles and replay the same models", () => {
  const scene = new Scene();
  const show = createTrafficModels(scene, net);
  for (const [street, seed, kind, name] of [
    ["central", 7, "bus", "City bus"],
    ["north", 6, "truck", "Three-axle box truck"],
    ["school", 30, "schoolBus", "Schulbus"],
  ] as const) {
    const { sim, session, step } = drive(street, seed);
    const actors = sim.actors.slice(0, 1);
    assert.equal(actors[0]!.kind, kind);
    show(actors, 0);
    const body = scene.getObjectByName(name)!;
    const start = body.position.clone();
    step();
    show(sim.actors.slice(0, 1), session.time);
    assert.ok(body.position.distanceTo(start) > 0);
    show(actors, 0);
    assert.ok(body.visible);
    assert.deepEqual(body.position, start);
  }
  assert.equal(scene.children.length, 3);
  assert.equal(drive("central", 0, 0).sim.actors.length, 0);
});

for (const [kind, seed] of [
  ["bus", 7],
  ["truck", 6],
  ["schoolBus", 30],
] as const) {
  const size = footprint[kind];
  test(
    kind +
      " stops by its front bumper, queues behind a car and restarts on green",
    () => {
      const line = net.controls.find((c) => c.road.id === 1 && !c.giveWay)!;
      for (const density of [1, 2]) {
        const { sim, step, session } = drive("central", seed, density);
        assert.equal(sim.actors[0]!.kind, kind);
        // Inspect the starting queue separately from nearby traffic.
        const queue = () =>
          sim.actors.filter((a) => {
            const q = local(a.p, session.p, session.yaw);
            return q.ahead > 0 && q.ahead < 36 && Math.abs(q.right) < 1;
          });
        assert.equal(queue().length, density);
        while (session.time < 7.9) {
          step();
          const [heavy, leader] = queue();
          const nose = move(heavy!.p, heavy!.yaw, size.length / 2);
          assert.ok(local(nose, line.point, line.yaw).ahead <= -0.37);
          if (leader) {
            const gap =
              distance(leader.p, heavy!.p) -
              (size.length + footprint[leader.kind].length) / 2;
            assert.ok(gap >= 1.799);
          }
        }
        const stopped = sim.actors[0]!;
        assert.equal(stopped.speed, 0);
        assert.ok(stopped.braking);
        const lead = queue().at(-1)!;
        const front = move(lead.p, lead.yaw, footprint[lead.kind].length / 2);
        assert.ok(
          Math.abs(local(front, line.point, line.yaw).ahead + 0.55) < 0.001,
        );
        while (session.time < 14) step();
        assert.ok(sim.actors[0]!.at > stopped.at);
      }
    },
  );

  test(
    kind +
      " detects nose, tail and side impacts without hitting the adjacent lane",
    () => {
      const { sim, session } = drive("central", seed);
      const actor = sim.actors[0]!;
      const reach = (size.length + driver.length) / 2;
      const side = (size.width + driver.width) / 2;
      for (const sign of [-1, 1]) {
        for (const delta of [-0.02, 0.02]) {
          const sameLane = move(actor.p, actor.yaw, sign * (reach + delta));
          const beside = move(actor.p, actor.yaw, 0, sign * (side + delta));
          for (const p of [sameLane, beside])
            assert.equal(
              touchesDriver({ p, yaw: actor.yaw }, actor),
              delta < 0,
            );
          const crossing = move(
            actor.p,
            actor.yaw,
            sign * ((size.length + driver.width) / 2 + delta),
          );
          assert.equal(
            touchesDriver({ p: crossing, yaw: actor.yaw + Math.PI / 2 }, actor),
            delta < 0,
          );
        }
      }
      session.p = move(actor.p, actor.yaw, -reach - 0.02);
      sim.step(0, session);
      assert.equal(sim.events.length, 0);
      session.p = move(actor.p, actor.yaw, -reach + 0.02);
      sim.step(0, session);
      sim.step(0, session);
      assert.deepEqual(
        sim.events.map((e) => e.kind),
        ["collision"],
      );
    },
  );
}

test("the northbound truck fully stops before the STOP bar and clears the turn", () => {
  const { sim, step } = drive("north", 6);
  const stop = net.controls.find((c) => c.stop && c.road.name === "彩霞北路")!;
  let stopped = false,
    turned = false;
  for (let i = 0; i < 900; i++) {
    step();
    const truck = sim.actors[0]!;
    const nose = move(truck.p, truck.yaw, footprint.truck.length / 2);
    const offset = local(nose, stop.point, stop.yaw).ahead;
    if (truck.speed === 0 && offset <= -0.37 && offset > -0.65) stopped = true;
    if (offset > 0) assert.ok(stopped);
    if (Math.cos(truck.yaw - stop.yaw) < 0.1) {
      turned = true;
      break;
    }
  }
  assert.ok(stopped && turned);
});

test("a bus follows a stopped driver by bumper clearance and resumes when the lane clears", () => {
  const { sim, session, step } = drive("central", 7);
  const bus = sim.actors[0]!;
  session.p = move(bus.p, bus.yaw, 13);
  for (let i = 0; i < 140; i++) step();
  const stopped = sim.actors[0]!;
  assert.equal(stopped.speed, 0);
  const gap =
    distance(stopped.p, session.p) - (footprint.bus.length + driver.length) / 2;
  assert.ok(Math.abs(gap - 1.8) < 0.001);
  assert.deepEqual(sim.events, []);
  session.p = move(session.p, session.yaw, 0, -3.3);
  step();
  assert.ok(sim.actors[0]!.speed > 0);
});

test("the same street can host any vehicle in either queue position, with stable replay variants", () => {
  const kinds = [new Set<string>(), new Set<string>()];
  const colours = new Set<number>();
  for (let seed = 0; seed < 128; seed++) {
    const { sim } = drive("central", seed, 2);
    assert.deepEqual(sim.actors, drive("central", seed, 2).sim.actors);
    assert.ok(sim.actors.filter((a) => a.kind !== "car").length <= 1);
    sim.actors.slice(0, 2).forEach((a, i) => {
      kinds[i]!.add(a.kind);
      if (a.kind === "car") colours.add(a.variant % 12);
    });
  }
  for (const slot of kinds)
    assert.deepEqual(slot, new Set(["car", "bus", "schoolBus", "truck"]));
  assert.equal(colours.size, 12);
  for (const street of ["ring", "stone"]) {
    for (const seed of [6, 7, 30]) {
      const { sim } = drive(street, seed, 2);
      assert.ok(sim.actors.length && sim.actors.every((a) => a.kind === "car"));
    }
  }
});
