import test from "node:test";
import assert from "node:assert/strict";
import { Scene } from "three";
import { cityCycleTrack } from "#core/practice/cityPaths.ts";
import { streetStart } from "#core/practice/cityStreets.ts";
import { drivingInput } from "#core/algorithms/driving/drivingSession.ts";
import { analyzeTiming } from "#core/algorithms/assessment/timing.ts";
import { createTrafficModels } from "#web/rendering/trafficModels.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import {
  cityDrive,
  controls,
  cycle,
  model,
  net,
} from "../fixtures/cityDrive.ts";

function run(street: string, density = 2, seed = 0) {
  const { session, examiner } = cityDrive();
  const start = streetStart(net, street)!;
  session.spawn(
    net.segments.find((s) => s.road.id === start.way && s.i === start.segment)!,
    start.at,
    start.reverse,
  );
  const sim = createTrafficSimulation(model, controls, cycle, {
    density,
    seed,
  });
  function tick(keys: string[] = [], dt = 1 / 60) {
    const held = new Set(keys);
    session.advance(dt, drivingInput(held));
    sim.step(dt, session);
    examiner.step(held, sim, "");
  }
  tick([], 0);
  function approach(kmh: number, stop = false) {
    while (session.time < 25 && !session.finished && session.p[0] < -71) {
      // Brake to rest 8 m before the centre of the T.
      if (stop && session.p[0] + session.speed ** 2 / 16 >= -83) {
        while (session.speed > 0) tick(["Space"]);
        break;
      }
      tick(session.speed * 3.6 < kmh ? ["ArrowUp"] : []);
    }
  }
  return { session, examiner, sim, tick, approach };
}

test("an empty garden approach has a known gap and waiting does not cost points", () => {
  const { sim, examiner, tick, approach } = run("garden", 0);
  approach(22, true);
  for (let i = 0; i < 60 * 25; i++) tick(["KeyD", "Space"]);
  assert.equal(sim.context.visibility, "clear");
  assert.equal(sim.context.priority, "go");
  assert.equal(sim.context.safeGap, true);
  assert.deepEqual(sim.actors, []);
  assert.deepEqual(analyzeTiming(examiner.frames), []);
  assert.deepEqual(examiner.findings, []);
  assert.equal(sim.priorityEvents.length, 0);
  for (let i = 0; i < 225; i++) tick(["ArrowUp"]);
  assert.deepEqual(
    sim.priorityEvents.map((e) => e.result),
    ["clear"],
  );
  assert.equal(sim.context.known, false);
});

test("yielding to traffic from the right then starting after it clears is recorded in replay", () => {
  for (const seed of [0, 7, 30]) {
    const { sim, examiner, tick, session, approach } = run("garden", 2, seed);
    approach(22, true);
    assert.ok(Math.abs(session.p[0] + 83) < 0.2);
    assert.equal(sim.context.priority, "wait");
    assert.equal(sim.context.conflict, true);
    assert.equal(sim.context.safeGap, false);
    assert.ok(
      sim.actors.some(
        (a) => a.kind === "car" && a.p[1] > 63 && a.indicator === -1,
      ),
    );
    for (let i = 0; i < 60 * 6; i++) tick(["KeyD", "Space"]);
    assert.equal(sim.context.priority, "go");
    assert.equal(sim.context.safeGap, true);
    assert.equal(sim.context.conflict, false);
    assert.ok(
      sim.actors.some(
        (a) =>
          a.kind === "car" && a.p[0] < -83 && Math.abs(a.p[1] - 58.5) < 0.05,
      ),
    );
    assert.deepEqual(
      analyzeTiming(examiner.frames).map((n) => n.kind),
      ["caution"],
    );
    for (let i = 0; i < 225; i++) tick(["ArrowUp"]);
    assert.deepEqual(
      sim.priorityEvents.map((e) => e.result),
      ["clear"],
    );
    assert.ok(
      examiner.frames.find((f) => f.t === sim.priorityEvents[0]!.time)?.context
        ?.known,
    );
    assert.deepEqual(examiner.findings, []);
  }
});

test("a right turn into the court clears the provisional through conflict", () => {
  const { sim, session, examiner, tick } = run("garden");
  let observed = 0,
    entries = 0;
  while (session.time < 20 && !session.finished && session.p[1] < 75) {
    const keys = session.speed * 3.6 < 20 ? ["ArrowUp"] : [];
    if (session.p[0] >= -92.2 && observed < 40) {
      if (observed === 0) session.signal(1);
      keys.push(observed++ < 20 ? "KeyD" : "KeyC");
    }
    if (session.p[0] >= -82 && session.yaw < Math.PI - 0.02)
      keys.push("ArrowRight");
    tick(keys);
    if (sim.priorityEntry) {
      entries++;
      assert.equal(sim.priorityEntry.result, "conflict");
    }
  }
  assert.equal(entries, 1);
  assert.equal(session.currentRoad.name, "南苑街");
  assert.ok(session.p[1] >= 75);
  assert.equal(examiner.collision, undefined);
  assert.deepEqual(sim.priorityEvents, []);
  assert.ok(!examiner.findings.some((f) => f.message === "未让右侧来车先行"));
});

test("a through collision confirms the original entry frame and approaching too fast still checks speeding", () => {
  const { sim, examiner, session, tick } = run("garden");
  let entries = 0;
  while (session.time < 20 && !examiner.collision && session.p[0] < -71) {
    tick(session.speed * 3.6 < 22 ? ["ArrowUp"] : []);
    if (sim.priorityEntry) {
      entries++;
      assert.equal(sim.priorityEntry.time, session.time);
      assert.deepEqual(sim.priorityEntry.p, session.p);
      assert.equal(sim.priorityEvents.length, 0);
    }
  }
  assert.equal(entries, 1);
  assert.ok(examiner.collision);
  assert.equal(session.currentEdge, model.junctions.edge(11, 1, false));
  assert.deepEqual(
    sim.priorityEvents.map((e) => e.result),
    ["conflict"],
  );
  const event = sim.priorityEvents[0]!;
  assert.ok(event.time < session.time);
  assert.equal(event.node, model.junctions.edge(11, 1, false)!.to);
  const findings = examiner.findings.filter(
    (f) => f.message === "未让右侧来车先行",
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.t, event.time);
  assert.deepEqual(findings[0]!.p, event.p);
  assert.equal(findings[0]!.way, event.road.id);
  assert.deepEqual(examiner.frames.find((f) => f.t === event.time)?.p, event.p);
  assert.equal(
    examiner.frames.find((f) => f.t === event.time)?.context?.priority,
    "wait",
  );
  const fast = run("garden");
  fast.approach(38);
  assert.ok(fast.examiner.findings.some((f) => f.speedLimit === 30));
  assert.deepEqual(
    fast.sim.priorityEvents.map((e) => e.result),
    ["unknown"],
  );
  assert.ok(
    fast.examiner.findings.some(
      (f) => f.kind === "skip" && f.message.includes("路权"),
    ),
  );
});

test("the minibus occludes the right approach only while it actually lies on the sight line", () => {
  const { sim, examiner, tick, approach } = run("garden", 3);
  approach(22, true);
  const occluded = examiner.frames.filter(
    (f) => f.context?.visibility === "blocked",
  );
  assert.ok(occluded.length > 0);
  for (const frame of occluded) {
    assert.ok(frame.actors.some((a) => a.kind === "schoolBus"));
    assert.equal(frame.context!.priority, "wait");
    assert.notEqual(frame.context!.safeGap, true);
  }
  for (let i = 0; i < 60 * 6; i++) tick(["Space"]);
  assert.equal(sim.context.visibility, "clear");
  assert.equal(sim.context.safeGap, true);
  assert.deepEqual(examiner.findings, []);
});

test("both directions use the same raised red track, ramps and crossings on replay", () => {
  const track = cityCycleTrack(net.roads)!;
  const { sim, session } = run("west"),
    other = run("west");
  const scene = new Scene();
  const render = createTrafficModels(scene, net);
  const crossed = new Set<string>();
  for (let i = 0; i < 38 * 30; i++) {
    const riders = sim.actors.filter((a) => a.kind === "bicycle");
    if (i === 0) assert.equal(riders.length, 2);
    if (i % 30 === 0) assert.deepEqual(sim.actors, other.sim.actors);
    if (i % 3 === 0) render(riders, session.time);
    for (const [index, r] of riders.entries()) {
      const side = Math.sign(Math.cos(r.yaw));
      const [x, z] = r.p;
      assert.ok(Math.abs(x - track.x - track.laneOffset * side) < 1e-6);
      if (i % 3 === 0)
        assert.ok(
          Math.abs(
            scene.children[index]!.position.y -
              net.height(r.p) -
              track.height(z),
          ) < 1e-6,
        );
      assert.ok(Math.abs(z) <= track.end);
      for (const crossing of track.crossings)
        if (Math.abs(z - crossing.z) < 0.1)
          crossed.add(side + "/" + crossing.z);
    }
    for (const drive of [{ session, sim }, other]) {
      drive.session.time += 1 / 30;
      drive.sim.step(1 / 30, drive.session);
    }
  }
  assert.equal(crossed.size, 4);
  assert.deepEqual(sim.events, []);
  assert.deepEqual(run("west", 0).sim.actors, []);
});

test("a westbound queue waits behind the red crossing and starts again after a northbound rider clears", () => {
  const { session } = cityDrive();
  session.currentRoad = net.roads.find((r) => r.name === "花园街")!;
  session.p = [-82, 58.5];
  session.yaw = -Math.PI / 2;
  const sim = createTrafficSimulation(model, controls, cycle, {
    density: 2,
    seed: 0,
  });
  const idle = drivingInput(new Set());
  let waiting = false,
    released = false;
  for (let i = 0; i < 60 * 10; i++) {
    session.advance(1 / 60, idle);
    sim.step(1 / 60, session);
    const bike = sim.actors.find(
      (a) => a.kind === "bicycle" && Math.cos(a.yaw) > 0,
    )!;
    const leader = sim.actors[1]!;
    if (Math.abs(bike.p[1] - 58.5) < 2) {
      assert.equal(leader.speed, 0);
      assert.ok(leader.p[0] > -106.4);
      waiting = true;
    }
    if (waiting && bike.p[1] < 55 && leader.p[0] < -113) released = true;
  }
  assert.ok(waiting && released);
});

test("riders stop behind a car already blocking the crossing and move after it clears", () => {
  const { session, sim } = run("west");
  const track = cityCycleTrack(net.roads)!;
  session.p = [track.x, 0];
  session.yaw = -Math.PI / 2;
  for (let i = 0; i < 30 * 22; i++) {
    session.time += 1 / 30;
    sim.step(1 / 30, session);
  }
  const riders = sim.actors.filter((a) => a.kind === "bicycle");
  assert.equal(riders.length, 2);
  assert.ok(riders.every((a) => a.speed === 0 && Math.abs(a.p[1]) > 2));
  assert.deepEqual(sim.events, []);
  session.p = [track.x - 10, 0];
  session.time += 1 / 30;
  sim.step(1 / 30, session);
  assert.ok(
    sim.actors.filter((a) => a.kind === "bicycle").every((a) => a.speed > 0),
  );
});
