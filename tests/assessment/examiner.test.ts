import assert from "node:assert/strict";
import test from "node:test";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import {
  DrivingSession,
  drivingInput,
} from "#core/algorithms/driving/drivingSession.ts";
import { createExaminer, viewFor } from "#core/algorithms/assessment/examiner.ts";
import { lanesFor } from "#core/algorithms/roads/lanes.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { MapData, Point, Road } from "#core/data/roads.ts";
import type { Lesson } from "#core/algorithms/driving/lessons.ts";
import type { Scenario } from "#core/algorithms/driving/scenario.ts";
import { createSignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import type { Observation, Traffic } from "#core/data/traffic.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";

type Options = {
  stop?: boolean;
  confirmed?: boolean;
  scenario?: Scenario["kind"];
  scoreSpeed?: boolean;
};

// Synthetic northbound two-lane road. Control at z=30, crossroad at z=0.
// Sample exact poses so crossing on either side of the front bumper is testable.
function setup(options: Options = {}) {
  const incoming: Road = {
    id: 1,
    name: "North",
    marked: true,
    lanes: 2,
    forward: 2,
    nodeIds: [10, 20, 30],
    points: [
      [0, 120],
      [0, 30],
      [0, 0],
    ],
    controls: [{ node: 20, index: 1, reverse: false, stop: !!options.stop }],
  };
  const branch = (id: number, end: Point): Road => ({
    id,
    name: "Exit",
    marked: false,
    lanes: 1,
    forward: 1,
    nodeIds: [30, id],
    points: [[0, 0], end],
  });
  const city: MapData = {
    roads: [
      incoming,
      branch(2, [50, 0]),
      branch(3, [-50, 0]),
      branch(4, [0, -50]),
    ],
    routing: {
      ways: {
        1: { oneway: "yes" },
        2: { oneway: "yes" },
        3: { oneway: "yes" },
        4: { oneway: "yes" },
      },
      restrictions: [],
      unsupported: [],
    },
    heights: [
      [330, 330],
      [330, 330],
    ],
  };
  const node: Observation = {
    id: "20",
    lat: 49.028 - 30 / 111195,
    lng: 12.13,
    source: "osm_node",
    ways: [{ way: 1, reverse: false }],
    category: options.stop ? "stop" : "signal_node",
    value: options.stop ? "stop" : "traffic_signals",
  };
  const traffic: Traffic = { signs: [], lamps: [], observations: [node] };
  if (options.confirmed && !options.stop)
    traffic.observations.push({
      ...node,
      id: "light",
      source: "mapillary_point",
      value: "object--traffic-light--general-upright-front",
      category: "signal_head",
      heading: 0,
    });
  const model = approachMap(city, traffic);
  const net = roadNetwork(city);
  const controls = buildControlGroups(model, traffic);
  if (options.confirmed && options.stop)
    controls.facilities[0]!.inferred = false;
  const cycle = createSignalCycle(controls, 3);
  const lesson: Lesson = {
    id: 1,
    lane: 1,
    target: 1,
    run: 32,
    exit: 2,
    control: net.controls[0]!,
    gate: [15, 0],
    yaw: Math.PI / 2,
    half: 2,
    name: "Exit",
  };
  const session = new DrivingSession(net, lesson, true, model.junctions);
  const scenario: Scenario | undefined = options.scenario && {
    kind: options.scenario,
    version: "test",
    ruleVersion: "test",
    seed: 1,
    way: 1,
    segment: 0,
    reverse: false,
    at: 0,
    node: 30,
    instruction: "test",
    decision: "wait",
    hiddenSignIds: [],
    signs: [],
    temporaryLimit: 30,
    startsAt: 20,
    endsAt: 60,
  };
  const sim = createTrafficSimulation(model, controls, cycle, {
    density: 0,
    seed: 1,
    scenario,
  });
  const examiner = createExaminer(session, controls, cycle, {
    scenario,
    scoreSpeed: !!options.scoreSpeed,
  });
  const [left, right] = lanesFor(incoming).map((l) => l.offset) as [
    number,
    number,
  ];
  function sample(
    t: number,
    z: number,
    opts: {
      x?: number;
      yaw?: number;
      speed?: number;
      keys?: string[];
      assess?: boolean;
    } = {},
  ) {
    const assess = opts.assess ?? true;
    examiner.setAssess(assess);
    session.time = t;
    session.p = [opts.x ?? right, z];
    session.yaw = opts.yaw ?? 0;
    session.speed = opts.speed ?? 4;
    session.advance(0, { up: false, down: false, brake: false, steering: 0 });
    assert.ok(
      session.currentEdge,
      "test pose must match a legal directed edge",
    );
    examiner.step(new Set(opts.keys ?? []), sim, "Rechts abbiegen.", assess);
  }
  const errors = () =>
    examiner.findings.filter((f) => f.kind === "error").map((f) => f.message);
  return {
    sample,
    session,
    examiner,
    errors,
    sim,
    left,
    right,
    cycle,
    controls,
  };
}

test("replay captures wheel pose and the end of reverse braking between samples", () => {
  const { session, examiner, sim } = setup();
  function step(...pressed: string[]) {
    const keys = new Set(pressed);
    session.advance(1 / 60, drivingInput(keys));
    examiner.step(keys, sim, "Rechts abbiegen.");
  }
  for (let i = 0; i < 4; i++) step("ArrowDown", "ArrowRight");
  step("ArrowUp");
  const braking = examiner.frames.at(-1)!;
  assert.ok(braking.speed < 0 && braking.braking);
  assert.ok(braking.travel < 0 && braking.curvature > 0);
  step("ArrowUp");
  const stopped = examiner.frames.at(-1)!;
  assert.ok(stopped.t > braking.t && stopped.t - braking.t < 0.095);
  assert.ok(stopped.speed === 0 && !stopped.braking);
  assert.ok(stopped.curvature < braking.curvature);
  assert.equal(stopped.travel, braking.travel);
});

test("view keys, instruction and indicator changes are recorded between ordinary samples", () => {
  const { sample, session, examiner } = setup();
  assert.equal(viewFor(new Set(["ArrowUp"])), "chase");
  const keys = ["KeyA", "KeyS", "KeyD", "KeyZ", "KeyC"];
  sample(0, 100);
  sample(0.01, 100);
  keys.forEach((key, i) => sample((i + 2) / 100, 100, { keys: [key] }));
  session.signal(1);
  sample(0.07, 100, { keys: ["KeyC"] });
  assert.deepEqual(
    examiner.frames.map((f) => f.view),
    [
      "chase",
      "leftMirror",
      "rear",
      "rightMirror",
      "leftShoulder",
      "rightShoulder",
      "rightShoulder",
    ],
  );
  assert.equal(examiner.frames.at(-1)?.indicator, 1);
  assert.equal(examiner.frames.at(-1)?.instruction, "Rechts abbiegen.");
  assert.equal(examiner.frames.at(-1)?.keys, "KeyC");
  assert.equal(examiner.frames[0]?.indicator, 0);
});
test("a lane change requires advance indication, a mirror check and the matching shoulder", () => {
  const { sample, session, left, errors } = setup();
  sample(0, 115, { x: left });
  session.signal(1);
  sample(1, 110, { x: left, keys: ["KeyD"] });
  sample(2, 105, { x: left, keys: ["KeyC"] });
  sample(3, 100);
  assert.deepEqual(errors(), []);
  // The observations used for the previous manoeuvre cannot be reused.
  sample(5, 90, { x: left });
  sample(6, 85, { x: left });
  assert.deepEqual(errors(), [
    "变道前未保持正确转向灯",
    "变道前缺少后视镜观察",
    "变道前缺少过肩观察",
  ]);
});
test("right turns consume prior observations and report each missed action once", () => {
  for (const prepared of [true, false]) {
    const { sample, session, errors } = setup();
    if (prepared) session.signal(1);
    sample(0, 10, { keys: prepared ? ["KeyS"] : [] });
    sample(1, 5, { keys: prepared ? ["KeyC"] : ["KeyZ"] });
    sample(2, 0, { x: 6, yaw: Math.PI / 2 });
    sample(3, 0, { x: 10, yaw: Math.PI / 2 });
    assert.deepEqual(
      errors().sort(),
      prepared
        ? []
        : [
            "右转前缺少后视镜观察",
            "右转前缺少过肩观察",
            "右转前未打转向灯",
          ].sort(),
    );
  }
});
test("a left turn rejects expired observations and distinguishes a wrong or cancelled signal", () => {
  for (const cancelled of [false, true]) {
    const { sample, session, left, errors } = setup();
    session.signal(cancelled ? -1 : 1);
    sample(0, 15, { x: left, keys: ["KeyA"] });
    sample(1, 12, { x: left, keys: ["KeyZ"] });
    sample(6, 3, { x: left });
    if (cancelled) session.signal(-1);
    sample(7, 0, { x: -7, yaw: -Math.PI / 2 });
    assert.deepEqual(errors(), [
      "左转前缺少后视镜观察",
      "左转前缺少过肩观察",
      cancelled ? "左转时未保持正确转向灯" : "左转前打错了方向灯",
    ]);
  }
});
test("red and red-yellow use the same phase as the scene, green and uncertain lights never penalize", () => {
  for (const [second, expected] of [
    [0.5, 3],
    [2, 2],
    [14, 0],
  ] as const) {
    for (const confirmed of [true, false]) {
      const { sample, cycle, controls, errors, examiner } = setup({
        confirmed,
      });
      const t = cycle.plans[0]!.period - cycle.plans[0]!.offset + second;
      assert.equal(cycle.forControl(20, 1, 0, t, 1), expected);
      assert.equal(cycle.verified(controls.groups[0]!), confirmed);
      sample(t - 0.5, 34);
      sample(t, 31.9);
      sample(t + 0.2, 31.1);
      assert.deepEqual(
        errors(),
        confirmed && expected !== 2 ? ["红灯越线"] : [],
      );
      if (!confirmed) assert.equal(examiner.findings[0]?.kind, "skip");
    }
  }
});
test("STOP uses a complete halt before a verified line, never an inferred line", () => {
  for (const confirmed of [true, false]) {
    for (const speed of [0, 0.2]) {
      const { sample, errors, examiner } = setup({ stop: true, confirmed });
      sample(0, 38);
      sample(1, 34, { speed });
      sample(2, 31.9);
      sample(3, 31);
      assert.deepEqual(
        errors(),
        confirmed && speed !== 0 ? ["STOP 线前没有完全停稳"] : [],
      );
      if (!confirmed) assert.equal(examiner.findings[0]?.kind, "skip");
    }
  }
});
test("jitter around a line cannot charge the same approach twice", () => {
  const { sample, errors } = setup({ stop: true, confirmed: true });
  sample(0, 38);
  sample(1, 31.9);
  sample(1.1, 32.5);
  sample(1.2, 31.9);
  assert.deepEqual(errors(), ["STOP 线前没有完全停稳"]);
});
test("an unknown conflict skips assessment, and only an active known conflict requires waiting", () => {
  for (const scenario of [
    "right-before-left",
    "roundabout",
    "merge",
  ] as const) {
    for (const [known, conflict, kind] of [
      [false, true, "skip"],
      [true, true, "error"],
      [true, false, "info"],
    ] as const) {
      const { sample, sim, examiner } = setup({ scenario });
      Object.assign(sim.context, { known, conflict });
      sample(0, 5);
      sample(1, 1.9);
      sample(1.1, 1.8);
      assert.deepEqual(
        examiner.findings.map((f) => f.kind),
        [kind],
      );
      sim.context.conflict = !conflict;
      assert.equal(
        examiner.frames.at(-1)?.context?.conflict,
        known ? conflict : undefined,
      );
    }
  }
});
test("temporary speed scoring is opt-in and fires once per continuous episode inside the interval", () => {
  for (const scoreSpeed of [false, true]) {
    const { sample, errors } = setup({ scenario: "works", scoreSpeed });
    sample(0, 105, { speed: 12 });
    assert.equal(errors().length, 0);
    sample(1, 99, { speed: 12 });
    sample(2, 87, { speed: 12 });
    assert.equal(errors().length, scoreSpeed ? 1 : 0);
    sample(3, 80, { speed: 6 });
    sample(4, 70, { speed: 10 });
    sample(5, 59, { speed: 10 });
    assert.equal(errors().length, scoreSpeed ? 2 : 0);
  }
});
test("off-route assessment turns all manoeuvre errors into skipped checks", () => {
  const { sample, examiner, errors } = setup();
  sample(0, 5, { assess: false });
  sample(1, 0, { x: 6, yaw: Math.PI / 2, assess: false });
  assert.ok(examiner.findings.length > 0);
  assert.ok(examiner.findings.every((f) => f.kind === "skip"));
  assert.deepEqual(errors(), []);
});
test("traffic events are consumed once and ambiguous collisions are excluded", () => {
  const { sample, sim, examiner } = setup();
  for (const scorable of [false, true]) {
    const t = Number(scorable);
    sim.events.push({
      time: t,
      actor: 7 + t,
      kind: "collision",
      distance: 0,
      scorable,
    });
    sample(t, 100);
    sample(t + 0.1, 100);
  }
  assert.deepEqual(
    examiner.findings.map((f) => f.kind),
    ["skip", "error"],
  );
});
