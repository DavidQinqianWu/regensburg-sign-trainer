import { CAR_LENGTH } from "./config.ts";
import type { ControlGroups } from "./controlGroups.ts";
import {
  drivingInput,
  type DrivingSession,
  type VehiclePose,
} from "./drivingSession.ts";
import type { DirectedEdge } from "./routing.ts";
import { lanesFor, laneWidth } from "./lanes.ts";
import { bearing, local, move, type Point } from "./roads.ts";
import type { Scenario } from "./scenario.ts";
import type { SignalCycle } from "./signalCycle.ts";
import type { Actor, createTrafficSimulation } from "./trafficSimulation.ts";
import type { TimingFrame } from "./timing.ts";
import { priorityRule, signedLimit } from "./roadRules.ts";

export type View = TimingFrame["view"];
export const views: Record<string, View> = {
  KeyA: "leftMirror",
  KeyS: "rear",
  KeyD: "rightMirror",
  KeyZ: "leftShoulder",
  KeyC: "rightShoulder",
};
export function viewFor(keys: Set<string>): View {
  let view: View = "chase";
  for (const key of keys) view = views[key] ?? view;
  return view;
}
export type Finding = {
  t: number;
  p: Point;
  way: number;
  road: string;
  message: string;
  basis: string;
  kind: "error" | "skip" | "info";
};
export type Frame = TimingFrame &
  VehiclePose & {
    way: number;
    lane: number | null;
    keys: string;
    actors: Actor[];
    instruction: string;
  };
type Simulation = ReturnType<typeof createTrafficSimulation>;
type Options = {
  scoreSpeed: boolean;
  scenario?: Scenario;
  approach?: DirectedEdge;
};
function position(edge: DirectedEdge, p: Point) {
  const origin = edge.road.points[edge.i + Number(edge.reverse)]!;
  const end = edge.road.points[edge.i + Number(!edge.reverse)]!;
  const yaw = bearing(origin, end);
  const { right, ahead } = local(p, origin, yaw);
  const lane = lanesFor(edge.road, edge.reverse).find(
    (l) => Math.abs(l.offset - right) <= l.width / 2,
  );
  return { lane, yaw, right, ahead, end };
}

// Observation windows are exercise parameters. They do not measure gaze.
export function createExaminer(
  session: DrivingSession,
  controls: ControlGroups,
  cycle: SignalCycle,
  options: Options,
) {
  const findings: Finding[] = [],
    frames: Frame[] = [];
  const observed = new Map<View, number>();
  const { scenario } = options;
  let previous: DirectedEdge | undefined;
  let lane: number | undefined,
    lastSignal = 0,
    lastTurn = -Infinity,
    lastChange = -Infinity;
  let previousFront: Point | undefined, stoppedAt: number | undefined;
  let crossedNode: number | undefined;
  let speeding = false,
    trafficEvents = 0;
  let enabled = true;
  const seen = new Set<string>();

  function log(
    message: string,
    basis: string,
    kind: Finding["kind"] = "error",
    road = session.currentRoad,
  ) {
    const { time: t, p } = session;
    if (!enabled && kind === "error") kind = "skip";
    findings.push({
      t,
      p: [...p],
      way: road.id,
      road: road.name,
      message,
      basis,
      kind,
    });
  }
  function observation(side: number, label: string) {
    const recent = (v: View) =>
      session.time - (observed.get(v) ?? -Infinity) < 5;
    const shoulder = side < 0 ? "leftShoulder" : "rightShoulder",
      mirror = side < 0 ? "leftMirror" : "rightMirror";
    if (!recent(mirror) && !recent("rear"))
      log(label + "前缺少后视镜观察", "模拟动作 · 前 5 秒未使用内镜或同侧外镜");
    if (!recent(shoulder))
      log(label + "前缺少过肩观察", "模拟动作 · 前 5 秒未使用同侧过肩键");
    observed.clear();
  }
  session.onTurn = (side, label) => {
    if (session.time - lastTurn < 1) return;
    lastTurn = session.time;
    observation(side, label);
  };
  session.onError = (text) => {
    const basis = text.includes("红灯")
      ? "预设练习 · 模拟信号"
      : text.includes("STOP")
        ? "预设练习 · STOP 线前 3 m"
        : text.includes("灯")
          ? "路口动作与转向灯记录"
          : "车辆轨迹与练习路网";
    log(text, basis);
  };

  function checkLane(edge: DirectedEdge, pos: ReturnType<typeof position>) {
    const index = pos.lane?.index;
    if (
      previous?.road !== edge.road ||
      previous.reverse !== edge.reverse ||
      !pos.lane ||
      lane === undefined
    ) {
      lane = index;
      return;
    }
    if (
      index === lane ||
      Math.abs(pos.right - pos.lane.offset) > laneWidth(edge.road) * 0.38
    )
      return;
    const side = index! > lane ? 1 : -1;
    lane = index;
    if (
      !edge.road.marked ||
      edge.road.roundabout ||
      session.time - lastChange < 1 ||
      session.time - lastTurn < 1
    )
      return;
    lastChange = session.time;
    if (lastSignal !== side || session.indicator !== side)
      log("变道前未保持正确转向灯", "同向标线车道变化 · StVO §7(5)");
    observation(side, "变道");
  }

  function checkLine(
    edge: DirectedEdge,
    pos: ReturnType<typeof position>,
    front: Point,
    sim: Simulation,
  ) {
    if (!session.free || !previousFront) return;
    const d = local(front, pos.end, pos.yaw).ahead;
    const before = local(previousFront, pos.end, pos.yaw).ahead;
    if (d < -3 && stoppedAt === edge.to) stoppedAt = undefined;
    if (d < -3 || edge.to !== crossedNode) crossedNode = undefined;
    if (edge.to === crossedNode) return;
    if (d >= -3 && d <= 0 && session.speed === 0) stoppedAt = edge.to;
    if (d <= 0 || before > 0 || !pos.lane) return;
    const node = edge.to;
    crossedNode = node;
    const control = edge.road.controls?.find(
      (c) => c.node === node && c.reverse === edge.reverse,
    );
    if (control) {
      const facility = controls.facilities.find(
        (f) => f.observation.id === String(node) && f.directions.includes(edge),
      );
      if (control.stop) {
        if (!facility || facility.reason || facility.inferred)
          log("STOP 线位置或方向待核实", "OSM " + node, "skip");
        else if (stoppedAt !== node)
          log("STOP 线前没有完全停稳", "OSM " + node);
      } else if (!control.yield) {
        const groups = controls
          .forEdge(edge)
          .filter((g) => g.lanes.includes(pos.lane!.index));
        if (groups.length !== 1 || !cycle.verified(groups[0]!))
          log("灯组或来向待核实", "OSM " + node, "skip");
        else {
          const state = cycle.phase(groups[0]!, session.time);
          if (state === 0 || state === 3)
            log("红灯越线", "模拟相位 · " + groups[0]!.id);
        }
      }
    }
    if (!options.approach && scenario?.node === node) checkPriority(sim);
  }
  function checkPriority(sim: Simulation) {
    if (!scenario || scenario.kind === "works" || seen.has("priority")) return;
    seen.add("priority");
    const rule = priorityRule({
      verified: sim.context.known,
      entrance: scenario.kind === "merge" ? "motorway-entry" : "ordinary",
      signs: scenario.kind === "roundabout" ? ["205", "215"] : [],
    });
    const basis = "模拟题设 · " + rule.basis;
    const road = options.approach?.road;
    if (!rule.gradable)
      log("来车状态不明确，跳过路权评估", basis, "skip", road);
    else if (sim.context.conflict)
      log("未让优先车辆先行", basis + " · 模拟冲突车辆", "error", road);
    else log("通过路权观察点", basis, "info", road);
  }

  function step(
    keys: Set<string>,
    sim: Simulation,
    instruction: string,
    assess = true,
    force = false,
  ) {
    enabled = assess;
    const {
      time: t,
      currentEdge: edge,
      p,
      yaw,
      speed,
      indicator,
      currentRoad,
    } = session;
    const view = viewFor(keys);
    if (view !== "chase") observed.set(view, t);
    const pos = edge && position(edge, p);
    const front = move(p, yaw, CAR_LENGTH / 2);
    // At a wide junction the nearest road can switch before the bumper
    // reaches the incoming endpoint. Keep the scenario's own crossing plane.
    if (
      options.approach &&
      previousFront &&
      speed > 0 &&
      !seen.has("priority")
    ) {
      const incoming = options.approach;
      const { end, yaw: entry } = position(incoming, p);
      const hit = local(front, end, entry);
      if (
        hit.ahead > 0 &&
        local(previousFront, end, entry).ahead <= 0 &&
        Math.cos(yaw - entry) > 0.6 &&
        lanesFor(incoming.road, incoming.reverse).some(
          (l) => Math.abs(hit.right - l.offset) <= l.width / 2 + 0.45,
        )
      )
        checkPriority(sim);
    }
    if (edge && pos && speed >= 0) {
      checkLane(edge, pos);
      checkLine(edge, pos, front, sim);
      if (
        options.scoreSpeed &&
        scenario?.kind === "works" &&
        edge.road.id === scenario.way &&
        edge.i === scenario.segment &&
        !edge.reverse
      ) {
        const limit = signedLimit(
          [
            {
              code: "274-" + scenario.temporaryLimit,
              at: scenario.startsAt!,
              until: scenario.endsAt!,
              verified: true,
            },
          ],
          pos.ahead,
        );
        const over =
          limit.gradable && limit.limit !== null && speed * 3.6 > limit.limit;
        if (over && !speeding)
          log(
            "施工区超速 · " + Math.round(speed * 3.6) + " km/h",
            limit.basis + " · 模拟 " + limit.limit + " km/h",
          );
        speeding = over;
      }
    } else {
      lane = undefined;
      if (speed > 0 && !edge && !seen.has("road")) {
        log("未匹配来向，相关动作不评分", "有向路网", "skip");
        seen.add("road");
      }
    }
    previous = edge;
    previousFront = front;
    lastSignal = indicator;
    while (trafficEvents < sim.events.length) {
      const e = sim.events[trafficEvents++]!;
      const action = {
        hazard: "行人出现",
        brake: "开始制动",
        collision: "发生碰撞",
      }[e.kind];
      log(
        action,
        "模拟参与者 " + e.actor + " · 距离 " + e.distance.toFixed(1) + " m",
        e.kind !== "collision" ? "info" : e.scorable ? "error" : "skip",
      );
    }
    const last = frames.at(-1),
      pressed = [...keys].join(" ");
    const pose = session.pose(drivingInput(keys));
    if (
      !force &&
      last &&
      t - last.t < 0.095 &&
      last.view === view &&
      last.braking === pose.braking &&
      last.speed < 0 === speed < 0 &&
      last.indicator === indicator &&
      last.keys === pressed &&
      last.instruction === instruction &&
      !session.finished
    )
      return;
    frames.push({
      t,
      ...pose,
      p: [...p],
      view,
      indicator,
      way: currentRoad.id,
      lane: pos?.lane?.index ?? null,
      keys: pressed,
      instruction,
      actors: sim.actors.map(
        ({ id, kind, p, yaw, speed, braking, indicator }) => ({
          id,
          kind,
          p: [...p],
          yaw,
          speed,
          braking,
          indicator,
        }),
      ),
      context: sim.context.known ? { ...sim.context } : undefined,
    });
  }
  return {
    step,
    frames,
    findings,
    log,
    setAssess(value: boolean) {
      enabled = value;
    },
  };
}
export type Examiner = ReturnType<typeof createExaminer>;
