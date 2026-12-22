import assert from "node:assert/strict";
import test from "node:test";
import {
  DrivingSession,
  drivingInput,
} from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer } from "#core/algorithms/assessment/examiner.ts";
import { laneConnections, roadWidth } from "#core/algorithms/roads/lanes.ts";
import type { Point } from "#core/data/roads.ts";
import {
  bearing,
  distance,
  local,
  mapPoint,
} from "#core/algorithms/roads/geometry.ts";
import { practiceReference } from "#core/practice/practiceMap.ts";
import { practiceGuide } from "#core/practice/practiceGuide.ts";
import { representsControl } from "#core/algorithms/signs/signEvidence.ts";
import {
  createSignalCycle,
  signalStatus,
} from "#core/algorithms/traffic/signalCycle.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import {
  cityDrive,
  controls,
  cycle as clock,
  model,
  net,
  start,
  traffic,
} from "../fixtures/cityDrive.ts";

const starts = [
  start,
  { way: 2, segment: 1, reverse: false, at: 40 },
  { way: 1, segment: 1, reverse: true, at: 48 },
  { way: 3, segment: 2, reverse: true, at: 36 },
  { way: 3, segment: 5, reverse: false, at: 40 },
];
const { graph, junctions } = model;
const cycle = createSignalCycle(controls, 0);

function spawn(index: number) {
  return spawnAt(starts[index]!);
}

function spawnAt(
  { way, segment, reverse, at }: typeof start,
  car = new DrivingSession(net, undefined, true, junctions),
) {
  const s = net.segments.find((s) => s.road.id === way && s.i === segment)!;
  assert.ok(at > 0 && at < s.length);
  car.spawn(s, at, reverse);
  car.advance(0, drivingInput(new Set()));
  assert.ok(car.currentEdge === junctions.edge(way, segment, reverse));
  return car;
}

function practiceDrive(point = start) {
  const { session: car, examiner: exam, tick } = cityDrive();
  spawnAt(point, car);
  const coast = new Set<string>();
  function holdUntil(reached: () => boolean, code: string) {
    const keys = new Set([code]);
    const deadline = car.time + 12;
    // Keep these STOP, signalling and observation runs within the posted 30.
    while (!reached() && !car.finished && car.time < deadline)
      tick(code === "ArrowUp" && car.speed * 3.6 >= 29 ? coast : keys);
    assert.ok(reached(), "Did not reach " + reached);
  }
  return { car, exam, holdUntil, tick };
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
  const south = controls.groups.find((g) => g.separatePhase)!;
  for (const [mode, expected] of [
    ["early", []],
    ["no-shoulder", ["右转前缺少过肩观察"]],
    ["tap", ["右转后视镜观察时间过短", "右转过肩观察时间过短"]],
    ["late", ["右转后视镜观察过晚", "右转过肩观察过晚"]],
    ["late-signal", ["右转转向灯开启过晚"]],
    ["cancel-restore", ["右转时未保持正确转向灯"]],
    ["switch-restore", ["右转时未保持正确转向灯"]],
  ] as const) {
    const { car, exam, holdUntil, tick } = practiceDrive();
    // Brake to a standstill with the car centre 4 m before the line.
    holdUntil(() => car.p[1] - car.speed ** 2 / 16 <= 14, "ArrowUp");
    holdUntil(() => car.speed === 0, "Space");
    assert.ok(Math.abs(car.p[1] - 14) < 0.25);
    holdUntil(
      () => signalStatus(clock, south, car.time, 1)?.phase === 2,
      "Space",
    );
    if (mode !== "late-signal") car.signal(1);
    const observedAt = car.time;
    function tap(...keys: string[]) {
      for (const key of ["LookRight", "KeyC"]) {
        tick(new Set([...keys, key]));
        tick(new Set([...keys, key]));
      }
    }
    if (mode === "tap") tap();
    else if (mode !== "late") {
      holdUntil(() => car.time >= observedAt + 0.4, "LookRight");
      holdUntil(
        () => car.time >= observedAt + 0.7,
        mode === "no-shoulder" ? "LookRight" : "KeyC",
      );
    }
    holdUntil(() => car.p[1] <= 7.5, "ArrowUp");
    assert.equal(signalStatus(clock, south, car.time, 1)?.phase, 2);
    if (mode === "late-signal") {
      holdUntil(() => car.yaw >= Math.PI / 45, "ArrowRight");
      car.signal(1);
    }
    if (mode === "cancel-restore" || mode === "switch-restore") {
      holdUntil(() => car.yaw >= Math.PI / 15, "ArrowRight");
      car.signal(mode === "cancel-restore" ? 1 : -1);
      holdUntil(() => car.yaw >= (2 * Math.PI) / 9, "ArrowRight");
      car.signal(1);
    }
    if (mode === "late") {
      holdUntil(() => car.yaw >= Math.PI / 6, "ArrowRight");
      tap("ArrowRight");
    }
    // Release early: the wheel needs a moment to straighten.
    holdUntil(() => car.yaw >= Math.PI / 2 - 0.08, "ArrowRight");
    holdUntil(() => car.p[0] >= 12, "ArrowUp");
    assert.ok(!car.finished && Math.abs(car.yaw - Math.PI / 2) < 0.02);
    assert.deepEqual(
      exam.findings.map((f) => f.message),
      expected,
      mode,
    );
    if (mode === "late" || mode === "tap") {
      assert.deepEqual(
        exam.frames
          .filter((f) => f.view === "rightMirror" || f.view === "rightShoulder")
          .map((f) => f.view),
        ["rightMirror", "rightShoulder"],
      );
      assert.ok(exam.findings.every((f) => f.basis.includes("右转约从")));
    }
  }
});

for (const [label, point] of [
  ["north", starts[1]!],
  ["west", { way: 8, segment: 1, reverse: false, at: 46 }],
] as const)
  test(`driving through the ${label} STOP without stopping is graded`, () => {
    const { car, exam, holdUntil } = practiceDrive(point);
    // Both starts are 56.7 m from the line. Continue beyond it but stay
    // short of the cross street so a second manoeuvre cannot mask the result.
    const origin = car.p;
    holdUntil(() => distance(origin, car.p) >= 60, "ArrowUp");
    assert.ok(!car.finished);
    assert.deepEqual(
      exam.findings.filter((f) => f.kind === "error").map((f) => f.message),
      ["STOP 线前没有完全停稳"],
    );
  });

test("the practice traffic light and examiner agree, including after a wait at rest", () => {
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
    const { car, exam, holdUntil } = practiceDrive();
    holdUntil(() => car.time >= wait, "Space");
    holdUntil(() => car.p[1] <= south.point[1], "ArrowUp");
    assert.equal(signalStatus(clock, south, car.time, 1)?.phase, wait ? 2 : 0);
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
      for (const key of ["LookRear", side > 0 ? "KeyC" : "KeyZ"]) {
        exam.step(new Set([key]), sim, "");
        car.time += 0.25;
      }
      exam.step(new Set(), sim, "");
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
