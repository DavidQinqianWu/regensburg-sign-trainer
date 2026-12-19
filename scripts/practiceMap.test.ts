import assert from "node:assert/strict";
import test from "node:test";
import { approachMap } from "../src/approaches.ts";
import { buildControlGroups } from "../src/controlGroups.ts";
import { DrivingSession, drivingInput } from "../src/drivingSession.ts";
import { createExaminer } from "../src/examiner.ts";
import { laneConnections, roadWidth } from "../src/lanes.ts";
import { practiceMap, practiceReference } from "../src/practiceMap.ts";
import { practiceGuide } from "../src/practiceGuide.ts";
import {
  type Point,
  bearing,
  distance,
  local,
  mapPoint,
  roadNetwork,
} from "../src/roads.ts";
import { representsControl } from "../src/signEvidence.ts";
import { createSignalCycle, signalStatus } from "../src/signalCycle.ts";
import { createTrafficSimulation } from "../src/trafficSimulation.ts";

const { city, traffic, start } = practiceMap();
const starts = [
  start,
  { way: 2, segment: 1, reverse: false, at: 40 },
  { way: 1, segment: 1, reverse: true, at: 48 },
  { way: 3, segment: 2, reverse: true, at: 36 },
  { way: 3, segment: 5, reverse: false, at: 40 },
];
const model = approachMap(city, traffic);
const { graph, junctions } = model;
const net = roadNetwork(city);
const controls = buildControlGroups(model, traffic);
const cycle = createSignalCycle(controls, 0);

function practiceLights() {
  const entry = net.controls.find(
    (c) => c.road.id === starts[0]!.way && !c.stop && !c.giveWay,
  )!;
  return createSignalCycle(controls, 0, { ...entry, rotation: "equal" });
}

function spawn(index: number) {
  return spawnAt(starts[index]!);
}

function spawnAt({ way, segment, reverse, at }: typeof start) {
  const s = net.segments.find((s) => s.road.id === way && s.i === segment)!;
  assert.ok(at > 0 && at < s.length);
  const car = new DrivingSession(net, undefined, true, junctions);
  car.spawn(s, at, reverse);
  car.advance(0, drivingInput(new Set()));
  assert.ok(car.currentEdge === junctions.edge(way, segment, reverse));
  return car;
}

test("all starts face the intended approaches and the first driver sees 30 on the right", () => {
  assert.deepEqual(
    starts.map((s, i) => {
      const car = spawn(i);
      assert.ok(!car.finished && car.currentEdge);
      return junctions.at(s.way, s.segment, s.reverse)?.kind;
    }),
    ["cross", "t", "t", "cross", "roundabout"],
  );
  const car = spawn(0);
  assert.deepEqual(car.p, [3.3, 46]);
  const sign = traffic.signs.find((s) => s.code === "274-30")!;
  const { ahead, right } = local(mapPoint(sign), car.p, car.yaw);
  assert.equal(sign.heading, 0);
  assert.ok(Math.abs(ahead - 19) < 0.001 && right > 1.75);
  const west = spawn(3);
  assert.equal(net.crossings.length, 2);
  assert.ok(
    net.crossings[0]!.zebra &&
      local(net.crossings[0]!.point, west.p, west.yaw).ahead > 0,
  );
  assert.equal(traffic.signs.filter((s) => s.code === "350").length, 4);
});

test("the connected loops are fully traversable with a counterclockwise three-arm roundabout", () => {
  const seen = new Set([graph.edges[0]!]);
  for (const incoming of seen) {
    assert.equal(
      roadWidth(incoming.road),
      [9.9, 9.9, 7, 7, 5, 6.6, 7, 7, 4.2, 5.6, 6, 6][incoming.road.id - 1],
    );
    const p = incoming.road.points[incoming.i]!;
    const { east, south } = practiceReference.grades;
    assert.ok(
      Math.abs(
        net.height(p) -
          (p[0] * east.rise) / east.metres -
          (p[1] * south.rise) / south.metres,
      ) < 1e-8,
    );
    const next = graph.successors(incoming);
    assert.ok(next.length);
    for (const outgoing of next) {
      assert.ok(laneConnections(junctions, incoming, outgoing).length);
      seen.add(outgoing);
    }
  }
  assert.equal(seen.size, graph.edges.length);
  assert.equal(junctions.rings.length, 1);
  const ring = junctions.rings[0]!;
  assert.ok(ring.closed);
  assert.equal(ring.entrances.length, 3);
  assert.equal(ring.exits.length, 3);
  for (const e of graph.edges.filter((e) => e.road.roundabout)) {
    const [x, z] = e.road.points[e.i]!,
      [u, v] = e.road.points[e.i + 1]!;
    const cx = practiceReference.block;
    assert.ok(!e.reverse && (x - cx) * v - (u - cx) * z < 0);
  }
  assert.equal(
    traffic.signs.filter((s) => s.stack?.join() === "205,215").length,
    3,
  );
});

test("the four school approaches give priority to both directions of the main road", () => {
  const branches = net.controls.filter(
    (c) => c.road.id === 7 || c.road.id === 8,
  );
  assert.equal(branches.length, 4);
  const seen = new Set<number>();
  for (const branch of branches) {
    const side = branch.road;
    const incoming = side.controls!.find((c) => c.node === branch.node)!;
    const junction = junctions.at(
      side.id,
      incoming.index - Number(!incoming.reverse),
      incoming.reverse,
    )!;
    const southSchool = side.id === 7 && !incoming.reverse;
    assert.equal(junction.kind, southSchool ? "cross" : "t");
    seen.add(junction.node);
    const main = side.id === 7 ? 4 : 7;
    assert.deepEqual(
      junction.exits.map((e) => e.road.id),
      southSchool ? [main, main, 11] : [main, main],
    );
    assert.equal(branch.stop, side.id === 8 && !incoming.reverse);
    assert.equal(branch.giveWay, !branch.stop);
    const priority = traffic.signs.filter((s) => {
      if (s.candidateWay !== main || s.code !== "306") return false;
      const { segment, reverse } = s.match!;
      return (
        segment !== null &&
        reverse !== null &&
        junctions.edge(main, segment, reverse)?.to === junction.node
      );
    });
    assert.deepEqual(
      new Set(priority.map((s) => s.match!.reverse)),
      new Set([true, false]),
    );
  }
  assert.equal(seen.size, 4);
});

test("the school zebra is a crossing on the road, and the footpath sign has no driving lane", () => {
  const crossing = net.crossings.find((c) => c.road.id === 7)!;
  assert.deepEqual(crossing.point, [-332, 0]);
  assert.ok(crossing.zebra);
  assert.ok(
    traffic.observations.some(
      (o) => o.id === String(crossing.node) && o.crossing === "zebra",
    ),
  );
  const signs = traffic.signs.filter((s) => s.candidateWay === 7);
  for (const reverse of [false, true]) {
    const way = signs.filter((s) => s.match?.reverse === reverse);
    const entry = way.find((s) => s.code === "136")!;
    const limit = way.find((s) => s.code === "274-30")!;
    const exit = way.find((s) => s.code === "274-50")!;
    assert.equal(entry.heading, 270);
    assert.equal(limit.heading, 270);
    assert.ok(mapPoint(entry)[0] > mapPoint(limit)[0]);
    assert.equal(exit.heading, 90);
    const zebra = way.find((s) => s.code === "350")!;
    const { ahead, right } = local(
      mapPoint(zebra),
      crossing.point,
      crossing.yaw + (reverse ? Math.PI : 0),
    );
    assert.ok(Math.abs(ahead + 2) < 1e-4 && right > 3.5);
  }
  const path = traffic.signs.find((s) => s.code === "239")!;
  assert.equal(path.candidateWay, null);
  assert.equal(path.match, undefined);
  assert.equal(
    new Set(traffic.signs.map((s) => s.id)).size,
    traffic.signs.length,
  );
});

test("the south approach splits left from through/right, each STOP or yield has one matching sign", () => {
  assert.equal(controls.unresolved.length, 0);
  assert.equal(controls.groups.length, 5);
  assert.equal(cycle.plans.length, 1);
  assert.equal(new Set(controls.groups.map((g) => g.node)).size, 4);
  for (const g of controls.groups) {
    assert.ok(cycle.verified(g));
    if (g.separatePhase) {
      assert.equal(g.road.id, starts[0]!.way);
      assert.equal(g.movement, g.lanes[0] === 0 ? "left" : "straight");
      assert.equal(g.exits.length, g.movement === "left" ? 1 : 2);
    } else {
      assert.equal(g.movement, "all");
      assert.equal(g.exits.length, 3);
    }
    assert.ok(Math.abs(Math.hypot(...g.point) - 10) < 0.001);
  }
  assert.ok(controls.facilities.every((f) => !f.inferred && !f.reason));
  for (const c of net.controls.filter((c) => c.stop || c.giveWay)) {
    const signs = traffic.signs.filter((s) =>
      representsControl(s, c.node, c.road.id),
    );
    assert.deepEqual(
      signs.map((s) => s.code),
      [c.stop ? "206" : "205"],
    );
    const pole = local(mapPoint(signs[0]!), c.point, c.yaw);
    assert.ok(Math.abs(pole.right - c.edge - 0.65) < 0.001);
    assert.ok(Math.abs(pole.ahead) < 0.001);
  }
});

test("turning right on green checks C independently of the D mirror and E indicator", () => {
  const clock = practiceLights();
  for (const shoulder of [true, false]) {
    const car = spawn(0);
    const exam = createExaminer(car, controls, clock, { scoreSpeed: false });
    const sim = createTrafficSimulation(model, controls, clock, {
      density: 0,
      seed: 0,
    });
    function hold(frames: number, ...codes: string[]) {
      const keys = new Set(codes);
      for (let i = 0; i < frames; i++) {
        car.advance(1 / 60, drivingInput(keys));
        sim.step(1 / 60, car);
        exam.step(keys, sim, "");
      }
    }
    hold(240);
    hold(207, "ArrowUp");
    hold(92, "Space");
    car.signal(1);
    hold(26, "KeyD");
    hold(16, shoulder ? "KeyC" : "KeyD");
    hold(119, "ArrowUp");
    hold(92, "ArrowRight");
    hold(40, "ArrowUp");
    assert.ok(!car.finished && Math.abs(car.yaw - Math.PI / 2) < 0.02);
    assert.deepEqual(
      exam.findings.map((f) => f.message),
      shoulder ? [] : ["右转前缺少过肩观察"],
    );
  }
});

for (const [label, point] of [
  ["north", starts[1]!],
  ["west", { way: 8, segment: 1, reverse: false, at: 46 }],
] as const)
  test(`driving through the ${label} STOP without stopping is graded`, () => {
    const car = spawnAt(point);
    const exam = createExaminer(car, controls, cycle, { scoreSpeed: false });
    const sim = createTrafficSimulation(model, controls, cycle, {
      density: 0,
      seed: 0,
    });
    const keys = new Set(["ArrowUp"]);
    for (let i = 0; i < 365; i++) {
      car.advance(1 / 60, drivingInput(keys));
      sim.step(1 / 60, car);
      exam.step(keys, sim, "");
    }
    assert.ok(!car.finished);
    assert.deepEqual(
      exam.findings.filter((f) => f.kind === "error").map((f) => f.message),
      ["STOP 线前没有完全停稳"],
    );
  });

test("the practice traffic light and examiner agree, including after a wait at rest", () => {
  const clock = practiceLights();
  const greens = new Set<string>();
  const period = clock.plans[0]!.period;
  assert.equal(period, 60);
  const south = controls.groups.find((g) => g.separatePhase)!;
  assert.equal(signalStatus(clock, south, 8), undefined);
  assert.equal(signalStatus(clock, south, 8, 1)?.phase, 2);
  assert.equal(signalStatus(clock, south, 8, 0)?.phase, 0);
  assert.equal(signalStatus(clock, south, 20, 1)?.phase, 0);
  assert.equal(signalStatus(clock, south, 20, 0)?.phase, 2);
  for (let t = 0; t < period; t++) {
    const active = controls.groups.filter((g) => clock.phase(g, t) === 2);
    assert.ok(active.length <= 1);
    active.forEach((g) => greens.add(g.id));
    for (const g of controls.groups) {
      assert.equal(clock.phase(g, t), clock.phase(g, t + period));
      const status = signalStatus(clock, g, t, g.lanes[0]);
      assert.ok(status?.remaining);
      assert.equal(status.phase, clock.phase(g, t));
      assert.notEqual(status.phase, clock.phase(g, t + status.remaining));
    }
  }
  assert.equal(greens.size, 5);
  for (const wait of [0, 5]) {
    const car = spawn(0);
    const exam = createExaminer(car, controls, clock, { scoreSpeed: false });
    const sim = createTrafficSimulation(model, controls, clock, {
      density: 0,
      seed: 0,
    });
    for (let i = 0; i < wait * 60 + 300; i++) {
      const keys = new Set([i < wait * 60 ? "Space" : "ArrowUp"]);
      car.advance(1 / 60, drivingInput(keys));
      sim.step(1 / 60, car);
      exam.step(keys, sim, "");
    }
    assert.deepEqual(
      exam.findings.filter((f) => f.kind === "error").map((f) => f.message),
      wait ? [] : ["红灯越线"],
    );
    if (!wait)
      assert.match(exam.findings[0]!.basis, /直行和右转共用灯显示红灯/);
  }
});

test("a full lap catches each missed turn once and accepts the same route with observations", () => {
  const guide = practiceGuide(net);
  for (const observe of [false, true]) {
    const car = spawn(0);
    const clock = practiceLights();
    const exam = createExaminer(car, controls, clock, { scoreSpeed: false }),
      sim = createTrafficSimulation(model, controls, clock, {
        density: 0,
        seed: 0,
      }),
      keys = new Set<string>();
    // Sample a lane-centred trajectory every 10 cm with red-light and STOP waits.
    let point: Point;
    function at(x: number, z: number, yaw: number, speed = 6) {
      car.p = [x, z];
      car.speed = speed;
      car.yaw = yaw;
      car.time += 1 / 60;
      car.advance(0, drivingInput(keys));
      sim.step(1 / 60, car);
      exam.step(keys, sim, "");

      assert.equal(car.finished, false);
      assert.ok(guide(car.p, yaw, car.currentRoad).path.length);
      point = car.p;
    }
    function prepare(side: number) {
      if (!observe) return;
      car.signal(side);
      for (const key of ["KeyS", side > 0 ? "KeyC" : "KeyZ"]) {
        exam.step(new Set([key]), sim, "");
      }
    }
    function straight(x: number, z: number) {
      let [px, pz] = point;
      let steps = Math.floor(distance(point, [x, z]) * 10),
        yaw = bearing(point, [x, z]);
      for (let i = 1; i <= steps; i++)
        at(px + ((x - px) * i) / steps, pz + ((z - pz) * i) / steps, yaw);
    }
    function arc(x: number, z: number, deg: number, turn: number) {
      const radius = distance(point, [x, z]),
        steps = Math.ceil(((Math.PI * radius) / 18) * Math.abs(turn));
      for (let k = 1; k <= steps; k++) {
        const angle = (Math.PI * (deg + (turn * k) / steps)) / 180;
        at(
          x + Math.cos(angle) * radius,
          z + Math.sin(angle) * radius,
          angle + (turn > 0 ? Math.PI : 0),
        );
      }
    }
    at(3.3, 46, 0);
    straight(3.3, 14);
    car.time = 8;
    straight(3.3, -103);
    at(3.3, -103, 0, 0);
    prepare(1);
    straight(3.3, -108.25);
    arc(9.3, -108.25, 180, 90);
    straight(92, -114.25);
    arc(92, -92, -90, 90);
    // Two 6 m turn radii meet the 13 m ring tangentially.
    const approach = Math.sqrt(19 ** 2 - 7.75 ** 2),
      a = (Math.acos(7.75 / 19) * 180) / Math.PI;
    straight(114.25, -approach);
    arc(108.25, -approach, 0, a);
    prepare(1);
    arc(116, 0, a - 180, 90 - 2 * a);
    arc(116 - approach, -7.75, 90 - a, a);
    straight(14, -1.75);
    const w = controls.groups.find((g) => g.road.id === 3 && g.reverse)!;
    for (let i = 0; i < 60 && clock.phase(w, car.time) !== 2; i++) car.time++;
    straight(-107.75, -1.75);
    prepare(-1);
    arc(-107.75, 8.25, -90, -90);
    straight(-117.75, 92);
    arc(-92, 92, 180, -90);
    straight(-6.7, 117.75);
    prepare(-1);
    arc(-6.7, 107.75, 90, -90);
    straight(3.3, 46);

    assert.deepEqual(
      exam.findings.map((f) => f.message),
      observe
        ? []
        : ["右转", "驶出环岛", "左转", "左转"].flatMap((turn) => [
            turn + "前缺少后视镜观察",
            turn + "前缺少过肩观察",
            turn + "前未打转向灯",
          ]),
    );
  }
});
