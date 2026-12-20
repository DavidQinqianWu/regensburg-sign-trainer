import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Scene } from "three";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { DrivingSession } from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { buildLessons } from "#core/algorithms/driving/lessons.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import { analyzeTiming } from "#core/algorithms/assessment/timing.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import { createTrafficModels } from "#web/rendering/trafficModels.ts";
import { createScenario } from "#core/algorithms/driving/scenario.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { distance, move } from "#core/algorithms/roads/geometry.ts";
import type { MapData, Road, Point } from "#core/data/roads.ts";
import { parseLanes } from "#core/algorithms/roads/lanes.ts";
import type { Traffic } from "#core/data/traffic.ts";

function simulation(
  kind: "road" | "signal" | "crossing" | "turn" | "stop" | "unlinked",
  density = 2,
  hazard = false,
) {
  const turn = kind === "turn";
  const main: Road = {
    id: 1,
    name: "Inbound",
    points: [
      [0, 60],
      [0, 20],
      [0, -50],
    ],
    nodeIds: [100, 101, 102],
    ...parseLanes({
      oneway: "yes",
      lanes: "1",
      ...(turn ? { "turn:lanes": "right", "cycleway:right": "lane" } : {}),
    }),
    rules: { maxspeed: "20" },
  };
  const roads = [main];
  if (turn) {
    main.points.pop();
    main.nodeIds!.pop();
    roads.push(
      {
        ...main,
        id: 2,
        turn: undefined,
        points: [
          [0, 20],
          [60, 20],
        ],
        nodeIds: [101, 104],
      },
      {
        ...main,
        id: 3,
        turn: undefined,
        points: [
          [0, 20],
          [0, -30],
        ],
        nodeIds: [101, 105],
      },
    );
  }
  const traffic: Traffic = { signs: [], observations: [], lamps: [] };
  if (kind === "crossing")
    main.crossings = [{ index: 1, node: 101, zebra: true }];
  if (kind === "signal" || kind === "stop" || kind === "unlinked")
    main.controls = [
      { index: 1, node: 101, stop: kind === "stop", reverse: false },
    ];
  if (kind === "crossing" || kind === "signal")
    traffic.observations.push({
      source: "osm_node",
      id: "101",
      value: "",
      category: kind === "signal" ? "signal_node" : "crossing",
      lat: 49.028 - 20 / 111195,
      lng: 12.13,
    });
  const city = {
    roads,
    heights: [],
    routing: {
      ways: {
        1: { oneway: "yes" },
        2: { oneway: "yes" },
        3: { oneway: "yes" },
      },
      restrictions: [],
      unsupported: [],
    },
  };
  const model = approachMap(city, traffic);
  const controls = buildControlGroups(model, traffic);
  const cycle = createSignalCycle(controls, 42);
  const sim = createTrafficSimulation(model, controls, cycle, {
    seed: 42,
    density,
    hazard,
  });
  const ego = {
    p: [0, 60] as Point,
    yaw: 0,
    speed: 0,
    time: 0,
    currentEdge: model.junctions.edge(1, 0),
  };
  const dt = 1 / 30;
  function step() {
    ego.time += dt;
    ego.p = move(ego.p, ego.yaw, ego.speed * dt);
    sim.step(dt, ego);
  }
  return { sim, ego, step, cycle, controls };
}

test("a queue brakes at a dead end and stays visible until the driver leaves", () => {
  for (const density of [0, 1, 3]) {
    const a = simulation("road", density),
      b = simulation("road", density);
    a.step();
    b.step();
    assert.equal(a.sim.actors.length, density);
    for (let i = 0; i < 750; i++) {
      a.step();
      b.step();
      const cars = a.sim.actors;
      if (i % 30 === 0) assert.deepEqual(cars, b.sim.actors);
      for (const [j, car] of cars.entries()) {
        assert.ok(car.speed <= 20 / 3.6);
        if (j) assert.ok(distance(car.p, cars[j - 1]!.p) >= 5.99);
      }
    }
    assert.equal(a.sim.actors.length, density);
    assert.ok(a.sim.actors.every((car) => car.speed === 0 && car.p[1] > -50));
    a.ego.p = [200, 60];
    a.step();
    assert.equal(a.sim.actors.length, 0);
  }
});

test("traffic stops at STOP and waits for the shared signal before crossing", () => {
  const missing = simulation("unlinked");
  missing.step();
  assert.equal(missing.sim.actors.length, 0);
  for (const kind of ["stop", "signal"] as const) {
    const { sim, step, ego, cycle, controls } = simulation(kind, 1);
    let stopped = false,
      passed = false;
    for (let i = 0; i < 950; i++) {
      step();
      const car = sim.actors[0];
      if (!car) break;
      if (car.speed === 0 && car.p[1] < 23) stopped = true;
      if (!passed && car.p[1] < 22.45 - 1e-6) {
        if (kind === "signal")
          assert.equal(cycle.phase(controls.groups[0]!, ego.time), 2);
        else assert.ok(stopped);
        passed = true;
      }
    }
    assert.ok(passed);
  }
});

test("a pedestrian crosses at the mapped point and a right-turning car yields to a bicycle", () => {
  const zebra = simulation("crossing", 1);
  zebra.step();
  assert.ok(zebra.sim.actors.some((a) => a.kind === "pedestrian"));
  for (let i = 0; i < 180; i++) zebra.step();
  assert.ok(!zebra.sim.actors.some((a) => a.kind === "pedestrian"));
  const bike = simulation("turn", 2);
  let waited = false,
    turned = false;
  for (let i = 0; i < 600; i++) {
    bike.step();
    const cyclist = bike.sim.actors.find((a) => a.kind === "bicycle");
    for (const car of bike.sim.actors.filter((a) => a.kind === "car")) {
      if (cyclist && car.speed === 0 && car.p[1] < 26) waited = true;
      if (car.p[0] > 7) turned = true;
      if (cyclist) assert.ok(distance(cyclist.p, car.p) > 1.9);
    }
  }
  assert.ok(waited && turned);
});

test("replay poses are independent of previous frames and reuse the model pool", () => {
  const scene = new Scene();
  const net = roadNetwork({
    roads: [],
    heights: [
      [330, 330],
      [330, 330],
    ],
  });
  const render = createTrafficModels(scene, net);
  const bike = simulation("turn", 2),
    pedestrian = simulation("crossing", 1);
  bike.step();
  pedestrian.step();
  const actors = [
    ...bike.sim.actors,
    ...pedestrian.sim.actors.filter((a) => a.kind === "pedestrian"),
  ];
  render(actors, 0);
  assert.equal(new Set(actors.map((a) => a.kind)).size, 3);
  assert.equal(scene.children.length, actors.length);
  const poses = scene.children.map((body) => body.position.toArray());
  render([], 1);
  assert.ok(scene.children.every((body) => !body.visible));
  render(actors, 0);
  assert.ok(scene.children.every((body) => body.visible));
  assert.deepEqual(
    scene.children.map((body) => body.position.toArray()),
    poses,
  );
});

test("sudden crossing logs visibility and braking and never scores an unavoidable collision", () => {
  const safe = simulation("road", 0, true);
  safe.ego.speed = 9;
  safe.step();
  assert.ok(safe.sim.events[0]!.distance > 0);
  assert.ok(safe.sim.events[0]!.scorable);
  for (let i = 0; i < 120; i++) {
    safe.ego.speed = Math.max(0, safe.ego.speed - 8 / 30);
    safe.step();
  }
  assert.deepEqual(
    safe.sim.events.map((e) => e.kind),
    ["hazard", "brake"],
  );
  const late = simulation("road", 0, true);
  late.ego.speed = 6.2;
  for (let i = 0; i < 120; i++) late.step();
  assert.deepEqual(
    late.sim.events.map((e) => e.kind),
    ["hazard", "collision"],
  );
  assert.ok(late.sim.events.every((e) => !e.scorable));
});

function mappedTraffic() {
  const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    readFileSync("public/traffic.json", "utf8"),
  );
  const model = approachMap(city, traffic),
    net = roadNetwork(city),
    controls = buildControlGroups(model, traffic);
  return { model, net, controls, traffic };
}
const mapped = mappedTraffic();
test("each mapped training scenario produces the requested gap, then releases it", () => {
  const { model, net, controls, traffic } = mapped;
  for (const kind of ["right-before-left", "roundabout", "merge"] as const)
    for (const seed of [1, 2]) {
      const scenario = createScenario(model, traffic, {
        kind,
        version: "test",
        seed,
      });
      const sim = createTrafficSimulation(
        model,
        controls,
        createSignalCycle(controls, seed),
        { seed, density: 1, scenario },
      );
      const seg = net.segments.find(
        (s) => s.road.id === scenario.way && s.i === scenario.segment,
      )!;
      const ego = {
        p: move(seg.a, seg.yaw, scenario.at),
        yaw: seg.yaw + (scenario.reverse ? Math.PI : 0),
        speed: 0,
        time: 0,
        currentEdge: model.junctions.edge(
          scenario.way,
          scenario.segment,
          scenario.reverse,
        ),
      };
      for (let i = 0; i < 270; i++) {
        ego.time += 1 / 30;
        sim.step(1 / 30, ego);
        if (!i) assert.equal(sim.context.conflict, seed === 1, kind);
      }
      assert.equal(sim.context.known, true);
      assert.ok(sim.context.clearSeconds > 1);
      assert.equal(sim.events.length, 0);
      assert.equal(sim.context.safeGap, undefined);
    }
});

test("seed 3 open intersection counts two observed gaps separated by actual cross traffic", () => {
  const { model, net, controls, traffic } = mapped;
  const scenario = createScenario(model, traffic, {
    kind: "right-before-left",
    seed: 3,
    version: "test",
  });
  const { way, segment, reverse, at } = scenario;
  const start = net.segments.find((s) => s.road.id === way && s.i === segment)!;
  const cycle = createSignalCycle(controls, 3);
  const lesson = buildLessons(net)[0]!;
  function run(look: "both" | "first" | "conflicts", hazard = false) {
    const sim = createTrafficSimulation(model, controls, cycle, {
      seed: 3,
      density: 1,
      scenario,
      hazard,
    });
    const session = new DrivingSession(net, lesson, true, model.junctions);
    session.spawn(start, at, reverse);
    const examiner = createExaminer(session, controls, cycle, {
      scenario,
      scoreSpeed: false,
      approach: model.junctions.at(way, segment, reverse)!.incoming,
    });
    const stopped = { up: false, down: false, brake: true, steering: 0 };
    session.advance(0, stopped);
    sim.step(0, session);
    assert.equal(sim.actors.length, 1);
    assert.equal(sim.actors[0]!.speed, 0);
    assert.equal(sim.context.conflict, true);
    const initial = structuredClone(sim.actors);
    sim.step(0, session);
    assert.deepEqual(sim.actors, initial);
    const conflicts: number[] = [];
    let active = false;
    for (let i = 0; i < 34 * 30; i++) {
      // Brake on approach so each run observes the gaps from the same
      // waiting position, regardless of which observation keys are used.
      const up = sim.context.distance > 15;
      session.advance(1 / 30, { ...stopped, up, brake: !up });
      sim.step(1 / 30, session);
      const { conflict, safeGap } = sim.context;
      if (conflict && !active) conflicts.push(session.time);
      active = conflict;
      if (conflict || hazard) assert.ok(!safeGap);
      const observe =
        look === "conflicts"
          ? conflict
          : safeGap && (look === "both" || conflicts.length === 1);
      examiner.step(
        new Set(observe ? ["KeyC"] : []),
        sim,
        scenario.instruction,
      );
    }
    assert.equal(session.speed, 0);
    assert.ok(sim.context.distance > 6 && sim.context.distance < 12);
    return {
      conflicts,
      notes: analyzeTiming(examiner.frames),
      frames: examiner.frames,
    };
  }
  const both = run("both");
  assert.equal(both.conflicts.length, 3);
  const missed = both.notes.filter((n) => n.kind === "missed-gap");
  assert.equal(missed.length, 1);
  assert.ok(missed[0]!.t >= both.conflicts[2]!);
  for (const look of ["first", "conflicts"] as const) {
    const cautious = run(look);
    assert.deepEqual(cautious.conflicts, both.conflicts);
    assert.ok(cautious.notes.some((n) => n.kind === "caution"));
    assert.ok(!cautious.notes.some((n) => n.kind === "missed-gap"));
  }
  assert.ok(
    run("both", true).frames.every((f) => f.context?.safeGap === undefined),
  );
});
