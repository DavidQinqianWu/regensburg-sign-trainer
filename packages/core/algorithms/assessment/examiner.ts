import { CAR_LENGTH } from "../../config.ts";
import type { ControlGroup, ControlGroups } from "../traffic/controlGroups.ts";
import {
  approachGraceSeconds,
  drivingInput,
  type DrivingSession,
  type VehiclePose,
} from "../driving/drivingSession.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import {
  lanesFor,
  laneWidth,
  roadWidth,
  laneShift,
  taperShift,
} from "../roads/lanes.ts";
import { bearing, delta, distance, local, move } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";
import type { Scenario } from "../driving/scenario.ts";
import type { SignalCycle } from "../traffic/signalCycle.ts";
import type {
  Actor,
  createTrafficSimulation,
} from "../traffic/trafficSimulation.ts";
import type { TimingFrame } from "./timing.ts";
import { priorityRule, signedLimit } from "../roads/roadRules.ts";
import { createOneWayCheck } from "./oneWayCheck.ts";
import { createLaneDiscipline } from "./laneDiscipline.ts";
import { mouseView, type Look } from "../driving/look.ts";
import { checkObservation, observed } from "./observation.ts";

export type View = TimingFrame["view"];
export const views: Record<string, View> = {
  LookLeft: "leftMirror",
  LookRear: "rear",
  LookRight: "rightMirror",
  KeyZ: "leftShoulder",
  KeyC: "rightShoulder",
};
export function viewFor(keys: Set<string>): View {
  let view: View = "chase";
  for (const key of keys) view = views[key] ?? view;
  return view;
}
export function driverLook(keys: Set<string>, mouse?: Look) {
  const keyboard = viewFor(keys);
  const look = keyboard === "chase" ? mouse : undefined;
  return { view: look ? mouseView(look) : keyboard, look };
}
export type Finding = {
  t: number;
  confirmedAt?: number;
  p: Point;
  way: number;
  road: string;
  message: string;
  basis: string;
  kind: "error" | "skip" | "info";
  speedLimit?: number;
};

// Practice feedback uses the dashboard reading. Posted limits stay unchanged.
const practiceTolerance = 5;
const exceededLimit = (speed: number, limit: number | null) =>
  limit !== null && Math.round(speed * 3.6) > limit + practiceTolerance
    ? limit
    : undefined;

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
  return findings.filter((e) => {
    // An exit can confirm a conflict after the car entered the junction.
    // Show it now in the live drive and at the original entry on replay.
    const start = replay ? e.t : (e.confirmedAt ?? e.t);
    return (
      e.speedLimit === undefined &&
      start <= time &&
      time - start < 3 &&
      (feedback || replay) &&
      e.kind === "error"
    );
  });
}

export type Frame = TimingFrame &
  VehiclePose & {
    way: number;
    lane: number | null;
    overLimit?: number;
    keys: string;
    look?: Look;
    actors: Actor[];
    instruction: string;
  };
type Simulation = ReturnType<typeof createTrafficSimulation>;
type Options = {
  scoreSpeed: boolean;
  mouseLook?: () => Look | undefined;
  limitAt?: (edge: DirectedEdge, p: Point) => number | null;
  scenario?: Scenario;
  approach?: DirectedEdge;
};
function position(edge: DirectedEdge, p: Point) {
  const origin = edge.road.points[edge.i + Number(edge.reverse)]!;
  const end = edge.road.points[edge.i + Number(!edge.reverse)]!;
  const yaw = bearing(origin, end);
  const { right: offset, ahead } = local(p, origin, yaw);
  const progress = ahead / (distance(origin, end) || 1);
  const shift = laneShift(edge, progress);
  const right = offset - shift;
  const lanes = lanesFor(edge.road, edge.reverse);
  // The outside lanes retain their width. The narrowing takes space
  // from the inside forward lane, never from opposing traffic.
  const median =
    right -
    roadWidth(edge.road) / 2 +
    lanes.length * laneWidth(edge.road) +
    (edge.reverse ? 0 : 2 * taperShift(edge, progress));
  const lane =
    median < 0
      ? undefined
      : lanes.find((l) => Math.abs(l.offset - right) <= l.width / 2);
  return { lane, yaw, right, ahead, end, median };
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
  let firstUnusedFrame = 0;
  // The turn this signal announced has been judged.
  let signalUsed = false;
  let lastTurnPlace: { label: string; travel: number; yaw: number } | undefined;
  const checkOneWay = createOneWayCheck(session.net);
  const discipline =
    session.free &&
    controls.facilities.some((f) => f.observation.source === "practice_node")
      ? createLaneDiscipline(session.net)
      : undefined;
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
  let busRun: { from: number; told: boolean } | undefined;
  let entryLane: ControlGroup | undefined;
  let speeding = false,
    trafficEvents = 0;
  let overLimit: number | undefined;
  let priorityIndex = 0;
  const clearCrossings: { t: number; basis: string }[] = [];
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
    const item: Finding = {
      t,
      p: [...p],
      way: road.id,
      road: road.name,
      message,
      basis,
      kind,
      speedLimit,
    };
    findings.push(item);
    return item;
  }
  function observation(side: number, label: string, signalValid = false) {
    checkObservation(
      frames,
      firstUnusedFrame,
      session.time,
      session.yaw,
      side,
      label,
      signalValid,
      log,
    );
    firstUnusedFrame = frames.length;
    signalUsed = true;
  }
  session.onTurn = (side, label, signalValid) => {
    if (session.time - lastTurn < 1) return;
    // Turning across a divided road meets two mapped junctions in one go.
    // The driver looks once for the whole turn.
    const same =
      lastTurnPlace?.label === label &&
      label !== "驶出环岛" &&
      session.travel - lastTurnPlace.travel < 25 &&
      Math.abs(delta(session.yaw, lastTurnPlace.yaw)) < Math.PI / 4;
    lastTurnPlace = { label, travel: session.travel, yaw: session.yaw };
    lastTurn = session.time;
    if (same) return;
    observation(side, label, signalValid);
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

  // Crossing a bus lane to turn right or to reach a yard is allowed, so only
  // a longer stretch along it counts, once per bus lane.
  function checkBusLane(pos: ReturnType<typeof position>) {
    if (!pos.lane?.bus || Math.cos(session.yaw - pos.yaw) < 0.9) {
      busRun = undefined;
      return;
    }
    busRun ??= { from: session.travel, told: false };
    const allowed = session.indicator > 0 ? 60 : 30;
    if (busRun.told || session.travel - busRun.from < allowed) return;
    busRun.told = true;
    log("在公交专用车道上行驶", "OSM 公交车道标注 · 标志 245");
  }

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
    const signalValid = lastSignal === side && session.indicator === side;
    if (!signalValid)
      log("变道前未保持正确转向灯", "同向标线车道变化 · StVO §7(5)");
    observation(side, "变道", signalValid);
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
    if (d <= 0 || before > 0) return;
    if (!pos.lane) {
      if (
        discipline &&
        edge.road.controls?.some(
          (c) => c.node === edge.to && c.reverse === edge.reverse,
        )
      ) {
        crossedNode = edge.to;
        log("越线时未匹配到本方向车道", "无法确认适用的灯组或停止线", "skip");
      }
      return;
    }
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
    const { view, look } = driverLook(keys, options.mouseLook?.());
    const pos = edge && position(edge, p);
    const laneIssue = discipline?.(edge, pos, p, speed);
    if (laneIssue) log(laneIssue, "模拟判定 · 按车身中心轨迹和道路标线判断");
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
      overLimit = exceededLimit(speed, limit);
      if (overLimit !== undefined && !speeding)
        log(
          speedWarning(speed, overLimit),
          `模拟判定 · 超出练习容差（限速加 ${practiceTolerance} km/h）`,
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
      checkBusLane(pos);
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
          limit.gradable && exceededLimit(speed, limit.limit) !== undefined;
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
    if (indicator !== lastSignal) signalUsed = false;
    lastSignal = indicator;
    while (priorityIndex < sim.priorityEvents.length) {
      const { result, basis, time, p, road } =
        sim.priorityEvents[priorityIndex++]!;
      if (result === "clear") clearCrossings.push({ t: time, basis });
      else {
        const conflict = result === "conflict";
        const finding = log(
          conflict ? "未让右侧来车先行" : "路权或通行条件不明确",
          basis,
          conflict ? "error" : "skip",
          road,
        );
        finding.confirmedAt = t;
        finding.t = time;
        finding.p = [...p];
      }
    }
    while (trafficEvents < sim.events.length) {
      const e = sim.events[trafficEvents++]!;
      log(
        e.kind === "hazard" ? "行人出现" : "开始制动",
        "模拟参与者 " + e.actor + " · 距离 " + e.distance.toFixed(1) + " m",
        "info",
      );
    }
    const last = frames.at(-1),
      pressed = [...keys].join(" ");
    const pose = session.pose(drivingInput(keys));
    if (
      !force &&
      last &&
      (last.t === t || (!sim.priorityEntry && findings.at(-1)?.t !== t)) &&
      t - last.t < 0.095 &&
      last.view === view &&
      !!last.look === !!look &&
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
      look,
      indicator,
      way: currentRoad.id,
      lane: pos?.lane?.index ?? null,
      overLimit,
      keys: pressed,
      instruction,
      actors: sim.actors.map((actor) => ({ ...actor, p: [...actor.p] })),
      context: sim.context.known ? { ...sim.context } : undefined,
    });
  }
  return {
    step,
    frames,
    findings,
    clearCrossings,
    // The looks still needed before the turn or lane change being signalled.
    get lookGuide() {
      const side = session.indicator;
      if (!side || signalUsed || session.speed < 0) return;
      return {
        side,
        ...observed(
          frames,
          firstUnusedFrame,
          session.time,
          session.yaw,
          side,
        ),
      };
    },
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
