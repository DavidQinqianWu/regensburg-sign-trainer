import { CAR_LENGTH } from "./config.ts";
import type { ControlGroup, ControlGroups } from "./controlGroups.ts";
import {
  approachGraceSeconds,
  drivingInput,
  type DrivingSession,
  type VehiclePose,
} from "./drivingSession.ts";
import type { DirectedEdge } from "./routing.ts";
import { lanesFor, laneWidth, roadWidth, laneShift } from "./lanes.ts";
import { bearing, delta, distance, local, move, type Point } from "./roads.ts";
import type { Scenario } from "./scenario.ts";
import type { SignalCycle } from "./signalCycle.ts";
import type { Actor, createTrafficSimulation } from "./trafficSimulation.ts";
import type { TimingFrame } from "./timing.ts";
import { priorityRule, signedLimit } from "./roadRules.ts";
import { createOneWayCheck } from "./oneWayCheck.ts";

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
  speedLimit?: number;
};

export function speedWarning(speed: number, limit: number) {
  return (
    "超速 · 限速 " + limit + " km/h，当前 " + Math.round(speed * 3.6) + " km/h"
  );
}

// Hiding live prompts must leave the recorded findings available on replay.
export function visibleErrors(
  findings: readonly Finding[],
  time: number,
  feedback: boolean,
  replay: boolean,
) {
  if (!feedback && !replay) return [];
  return findings.filter(
    // Speed has a live value and clears as soon as the car slows down.
    (e) =>
      e.speedLimit === undefined &&
      e.t <= time &&
      time - e.t < 3 &&
      e.kind === "error",
  );
}

export type Frame = TimingFrame &
  VehiclePose & {
    way: number;
    lane: number | null;
    overLimit?: number;
    keys: string;
    actors: Actor[];
    instruction: string;
  };
type Simulation = ReturnType<typeof createTrafficSimulation>;
type Options = {
  scoreSpeed: boolean;
  limitAt?: (edge: DirectedEdge, p: Point) => number | null;
  scenario?: Scenario;
  approach?: DirectedEdge;
};
function position(edge: DirectedEdge, p: Point) {
  const origin = edge.road.points[edge.i + Number(edge.reverse)]!;
  const end = edge.road.points[edge.i + Number(!edge.reverse)]!;
  const yaw = bearing(origin, end);
  const { right: offset, ahead } = local(p, origin, yaw);
  const right = offset - laneShift(edge, ahead / (distance(origin, end) || 1));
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
  const checkOneWay = createOneWayCheck(session.net);
  // Only authored restrictions pin the direction on a through road. Missing
  // routing edges by themselves are never evidence of a forbidden turn.
  const rightOnly = session.net.restrictions.filter(
    (r) => r.rule === "only_right_turn" && r.toReverse !== undefined,
  );
  let requiredTurn:
    { incoming: DirectedEdge; rule: (typeof rightOnly)[number] } | undefined;
  const { scenario } = options;
  let previous: DirectedEdge | undefined;
  let lastMatched = -Infinity;
  let lane: number | undefined,
    lastSignal = 0,
    lastTurn = -Infinity,
    lastChange = -Infinity;
  let previousFront: Point | undefined, stoppedAt: number | undefined;
  let crossedNode: number | undefined;
  let entryLane: ControlGroup | undefined;
  let speeding = false,
    trafficEvents = 0;
  let overLimit: number | undefined;
  let enabled = true;
  const seen = new Set<string>();

  function log(
    message: string,
    basis: string,
    kind: Finding["kind"] = "error",
    road = session.currentRoad,
    speedLimit?: number,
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
      speedLimit,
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
          log(
            "STOP 线前没有完全停稳",
            facility.observation.source === "practice_node"
              ? "车头经过 STOP 线前 3 米内没有停稳"
              : "OSM " + node,
          );
      } else if (!control.yield) {
        const groups = controls
          .forEdge(edge)
          .filter((g) => g.lanes.includes(pos.lane!.index));
        if (groups.length !== 1 || !cycle.verified(groups[0]!))
          log("灯组或来向待核实", "OSM " + node, "skip");
        else {
          if (groups[0]!.separatePhase) entryLane = groups[0]!;
          const state = cycle.phase(groups[0]!, session.time);
          if (state === 0 || state === 3) {
            const signal = groups[0]!.separatePhase
              ? groups[0]!.movement === "left"
                ? "左转箭头灯"
                : "直行和右转共用灯"
              : "当前车道信号灯";
            log(
              "红灯越线",
              "车头越过停止线时，" +
                signal +
                "显示" +
                (state === 3 ? "红黄灯" : "红灯"),
            );
          }
        }
      }
    }
    if (!options.approach && scenario?.node === node) checkPriority(sim);
  }

  // The legal route graph deliberately excludes the other exit. Remember
  // the incoming arm while turning, even when no edge matches in the middle.
  function checkRequiredTurn(
    edge: DirectedEdge | undefined,
    pos: ReturnType<typeof position> | undefined,
  ) {
    if (!session.free || !rightOnly.length) return;
    if (session.speed < 0) {
      requiredTurn = undefined;
      return;
    }
    if (!edge || !pos) return;
    if (edge !== previous) {
      const rule = rightOnly.find(
        (r) => r.from === edge.road.id && r.via === edge.to,
      );
      if (rule) requiredTurn = { incoming: edge, rule };
    }
    if (!requiredTurn || edge === requiredTurn.incoming || session.speed === 0)
      return;
    const { incoming, rule } = requiredTurn;
    if (edge.to === rule.via) return;
    if (edge.from !== rule.via || edge.road.id !== rule.to) {
      requiredTurn = undefined;
      return;
    }
    // Wait for the car to leave the shared junction surface, facing the
    // departure direction. A nose over the centre line is not a turn.
    if (
      pos.ahead < roadWidth(incoming.road) / 2 ||
      Math.cos(session.yaw - pos.yaw) < 0.9
    )
      return;
    requiredTurn = undefined;
    if (edge.reverse !== rule.toReverse)
      log(
        "违反强制右转指示",
        "模拟标志 209 · " +
          incoming.road.name +
          "出口只允许右转，实际左转进入" +
          edge.road.name,
        "error",
        incoming.road,
      );
  }

  // Keep the lane selected at the line until the vehicle clears the shared
  // pavement. A momentary straight match while beginning a turn is ambiguous.
  function checkExit(edge: DirectedEdge | undefined, front: Point) {
    const group = entryLane;
    if (!group) return;
    if (session.speed < 0 && local(front, group.point, group.yaw).ahead <= 0) {
      entryLane = undefined;
      if (crossedNode === group.node) crossedNode = undefined;
      return;
    }
    if (distance(session.p, group.point) > 30) {
      entryLane = undefined;
      return;
    }
    if (!edge || session.speed < 0) return;
    const exit = controls
      .forEdge(group.edge)
      .flatMap((g) => g.exits)
      .find(
        (e) =>
          e === edge ||
          (e.to === edge.from &&
            e.road === edge.road &&
            e.reverse === edge.reverse),
      );
    if (!exit) return;
    const { ahead, yaw } = position(exit, session.p);
    if (ahead < roadWidth(group.road) / 2) return;
    entryLane = undefined;
    if (group.exits.includes(exit)) return;
    const angle = delta(yaw, group.yaw);
    const action =
      Math.abs(angle) < Math.PI / 6 ? "直行" : angle < 0 ? "左转" : "右转";
    const label = group.movement === "left" ? "左转专用道" : "直行或右转车道";
    log(
      label + "不能" + action,
      "模拟标线 · 按越过停止线时的车道判断",
      "error",
      group.road,
    );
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
    const wrongWay = checkOneWay(session);
    if (wrongWay.message && wrongWay.basis)
      log(wrongWay.message, wrongWay.basis);
    checkRequiredTurn(edge, pos);
    checkExit(edge, front);
    if (options.scoreSpeed && options.limitAt && !scenario) {
      // Score the same integer the driver sees. A brief gap between matched
      // roads cannot establish a second violation or a new numerical limit.
      const limit = edge && speed > 0 ? options.limitAt(edge, p) : null;
      overLimit =
        limit !== null && Math.round(speed * 3.6) > limit ? limit : undefined;
      if (overLimit !== undefined && !speeding)
        log(
          speedWarning(speed, overLimit),
          "彩虹城 · 首次超过该路段限速时的表速",
          "error",
          currentRoad,
          overLimit,
        );
      if (edge || speed <= 0) speeding = overLimit !== undefined;
    }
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
      lastMatched = t;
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
      // Matching may switch roads a few frames before the car aligns with
      // the new edge. Only warn about a sustained loss of orientation.
      if (
        speed > 0 &&
        !edge &&
        !wrongWay.active &&
        t - lastMatched > approachGraceSeconds &&
        !seen.has("road")
      ) {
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
      (last.t === t || findings.at(-1)?.t !== t) &&
      t - last.t < 0.095 &&
      last.view === view &&
      last.overLimit === overLimit &&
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
      overLimit,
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
    get overLimit() {
      return overLimit;
    },
    log,
    setAssess(value: boolean) {
      enabled = value;
    },
  };
}
export type Examiner = ReturnType<typeof createExaminer>;
