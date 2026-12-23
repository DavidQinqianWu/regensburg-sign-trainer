import { insideMap, CAR_LENGTH } from "../../config.ts";
import { cityCycleTrack } from "../../practice/cityPaths.ts";
import {
  carLanes,
  laneWidth,
  lanesFor,
  refugeShift,
  roadWidth,
} from "../roads/lanes.ts";
import { roadLayer } from "../roads/roadVisibility.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import {
  bearing,
  clamp,
  delta,
  distance,
  local,
  move,
} from "../roads/geometry.ts";
import type { Network } from "../roads/network.ts";
import type { Point, Road } from "../../data/roads.ts";
import { lightPhase, TurnJudge } from "../assessment/judge.ts";
import { labels, type Lesson } from "./lessons.ts";
import type { buildJunctions } from "../roads/junctions.ts";

type Input = { up: boolean; down: boolean; brake: boolean; steering: number };
export function drivingInput(keys: ReadonlySet<string>): Input {
  return {
    up: keys.has("ArrowUp"),
    down: keys.has("ArrowDown"),
    brake: keys.has("Space"),
    steering: Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft")),
  };
}
export type VehiclePose = ReturnType<DrivingSession["pose"]>;
type Junctions = ReturnType<typeof buildJunctions>;

// Keep the incoming direction through brief matching gaps mid-turn.
export const approachGraceSeconds = 1;

// Model a modest passenger car. The vehicle's top speed is independent of
// the posted limit. Speeds are in m/s, acceleration in m/s².
export const topSpeed = 180 / 3.6;
export const driveAcceleration = (speed: number) =>
  1.8 / (1 + (speed / 26) ** 2);

// Full lock gives the tightest circle only at walking pace. Above that the
// sideways force limits the curve, as it does for a real driver.
const tightestRadius = 5.2;
const sidewaysLimit = 4.5;
export const sharpestCurvature = (speed: number) =>
  Math.min(1 / tightestRadius, sidewaysLimit / Math.max(1, speed ** 2));
// How fast the wheel follows a held key, and how fast it straightens or
// changes sides, per second.
const turnInRate = 5;
const unwindRate = 9;

// One session per restart. The caller supplies simulation time and controls.
export class DrivingSession {
  readonly net: Network;
  readonly lesson?: Lesson;
  readonly free: boolean;
  currentRoad: Road;
  p: Point;
  yaw: number;
  speed = 0;
  indicator = 0;
  time = 0;
  finished = false;
  crossed = false;
  errors: string[] = [];
  onError?: (error: string) => void;
  onTurn?: (side: number, label: string, signalValid?: boolean) => void;
  lessonPhase?: (seconds: number) => number;

  private steer = 0;
  private assistAfter = 0;
  travel = 0;
  private reverseLock = false;
  private judge = new TurnJudge();
  private readonly junctions?: Junctions;
  private approach?: DirectedEdge;
  private junctionEntry?: { edge: DirectedEdge; signal: number };
  private matchTime = -Infinity;
  private approachSignal = 0;
  private cancelAt = Infinity;
  private entryYaw?: number;
  private turnTime = 0;
  private stopped = false;
  private lane = -1;

  constructor(
    net: Network,
    lesson: Lesson | undefined,
    free: boolean,
    junctions?: Junctions,
  ) {
    this.net = net;
    this.junctions = junctions;
    this.lesson = lesson;
    this.free = free;
    if (!lesson) {
      if (!free) throw Error("A guided drive needs a lesson");
      const start = net.segments[0]!;
      this.currentRoad = start.road;
      this.p = start.a;
      this.yaw = start.yaw;
      return;
    }
    const c = lesson.control;
    this.currentRoad = c.road;
    this.yaw = c.yaw;
    this.p = move(
      c.point,
      c.yaw,
      -lesson.run,
      c.edge - laneWidth(c.road) * (c.lanes - lesson.lane - 0.5),
    );
  }

  spawn(segment: Network["segments"][number], at: number, reverse = false) {
    this.currentRoad = segment.road;
    this.approach = undefined;
    this.junctionEntry = undefined;
    this.yaw = segment.yaw + (reverse ? Math.PI : 0);
    const { a, yaw, length, road } = segment;
    const along = clamp(at, 0, length);
    this.p = move(
      a,
      yaw,
      along,
      (reverse ? -1 : 1) *
        ((carLanes(road, reverse).at(-1)?.offset ?? 0) +
          refugeShift(road, move(a, yaw, along))),
    );
  }

  signal(direction: number) {
    this.cancelAt = Infinity;
    this.indicator = this.indicator === direction ? 0 : direction;
    // A key press may be the last input before the edge changes. Capture
    // it immediately, even when waiting at an angle to the road.
    if (this.indicator && (this.speed === 0 || Math.abs(this.steer) < 0.05)) {
      this.approachSignal = this.indicator;
      if (this.junctionEntry) this.junctionEntry.signal = this.indicator;
    }
  }

  private front({ control: c }: Lesson) {
    return local(move(this.p, this.yaw, CAR_LENGTH / 2), c.point, c.yaw);
  }

  get currentEdge() {
    return this.matchTime === this.time ? this.approach : undefined;
  }

  get remaining() {
    return this.lesson ? Math.max(0, -this.front(this.lesson).ahead) : 0;
  }

  private report(error: string) {
    this.onError?.(error);
    if (!this.errors.includes(error)) this.errors.push(error);
  }

  private isBraking({ brake, up, down }: Input) {
    return (
      brake ||
      (down && (this.speed > 0 || this.reverseLock)) ||
      (up && this.speed < 0)
    );
  }

  private get curvature() {
    return this.steer * sharpestCurvature(this.speed);
  }

  // The curvature that leads back to the middle of the lane.
  private laneAssist() {
    const edge = this.currentEdge;
    if (
      !edge ||
      this.lesson ||
      this.indicator ||
      this.speed < 1 ||
      this.time < this.assistAfter
    )
      return 0;

    // Leave junctions, short bend segments and the narrowing lane to the driver.
    const { road, i, reverse } = edge;
    const from = road.points[i + Number(reverse)]!;
    const to = road.points[i + Number(!reverse)]!;
    if (
      !road.marked ||
      road.roundabout ||
      (road.profile?.endWidth !== undefined && i === road.points.length - 2) ||
      distance(from, to) < 8 ||
      this.net.junctions.some((p) => distance(p, this.p) < 9)
    )
      return 0;

    const yaw = bearing(from, to);
    const heading = delta(yaw, this.yaw);
    if (Math.abs(heading) > 0.12) return 0;
    const { ahead, right: offset } = local(this.p, from, yaw);
    const right = offset - refugeShift(road, move(from, yaw, ahead));
    const lane = lanesFor(road, reverse).find(
      (l) => Math.abs(l.offset - right) < l.width / 3,
    );
    if (!lane) return 0;

    // Aim about a second ahead. Limit both the approach angle and wheel input.
    const aim = clamp(
      (lane.offset - right) / Math.max(9, this.speed),
      -0.05,
      0.05,
    );
    const correction = clamp(3 * (heading + aim), -0.12, 0.12);
    return correction / Math.max(tightestRadius, this.speed * 0.95);
  }

  // Capture absolute wheel travel so replay can jump to any frame without
  // integrating from the beginning. Keep brake and reverse independent.
  pose(input: Input) {
    const { p, yaw, speed, travel, curvature } = this;
    return { p, yaw, speed, travel, curvature, braking: this.isBraking(input) };
  }

  private drive(dt: number, input: Input) {
    const { up, down } = input;
    if (!down) this.reverseLock = false;
    if (down && this.speed > 0) this.reverseLock = true;
    const brake = this.isBraking(input);
    if (brake || (!down && !up)) {
      const coast = 0.65 + 0.0006 * this.speed ** 2;
      this.speed =
        Math.sign(this.speed) *
        Math.max(0, Math.abs(this.speed) - dt * (brake ? 8 : coast));
    } else if (up) {
      this.speed = Math.min(
        topSpeed,
        this.speed + dt * driveAcceleration(this.speed),
      );
    } else this.speed = Math.max(-4, this.speed - dt * 2.7);
    // Let the wheel unwind before helping, including between quick taps.
    if (input.steering) this.assistAfter = this.time + dt + 0.15;
    const turn =
      input.steering || this.laneAssist() / sharpestCurvature(this.speed);
    this.time += dt;
    const turningIn = input.steering * this.steer >= 0 && input.steering !== 0;
    const response = turningIn ? turnInRate : unwindRate;
    this.steer += (turn - this.steer) * Math.min(1, dt * response);
    const metres = this.speed * dt;
    this.travel += metres;
    this.yaw += metres * this.curvature;
    this.p = move(this.p, this.yaw, metres);
  }

  advance(dt: number, input: Input) {
    if (this.finished) return;
    this.drive(dt, input);
    const dist = this.lesson ? distance(this.p, this.lesson.control.point) : 0;
    let roadAtCar = this.net.nearest(
      this.p,
      this.free ? this.currentRoad : undefined,
      this.lesson ? undefined : this.yaw,
    );
    if (this.free && roadAtCar.gap > 2) {
      // On a wide junction the next road can begin far from the shared node.
      // Take the road under the car, unless it belongs to a bridge above.
      const under = this.net.nearest(this.p, undefined, this.yaw);
      if (under.way && under.gap <= 0.45 && roadLayer(under.way) === roadLayer(this.currentRoad)) roadAtCar = under;
    }
    if (roadAtCar.way) this.currentRoad = roadAtCar.way;
    if (
      (roadAtCar.gap > 0.45 &&
        !this.net.paved?.(this.p, roadAtCar.way ?? this.currentRoad)) ||
      (!this.free && this.lesson && dist > this.lesson.run + 16) ||
      !insideMap(49.028 - this.p[1] / 111195, 12.13 + this.p[0] / 72945)
    ) {
      const track =
        this.free && this.speed > 0 && cityCycleTrack(this.net.roads);
      // Leaving a side street along the track differs from driving across
      // the marked cycle crossing on the street's own asphalt.
      const [x, z] = this.p;
      const onTrack =
        track &&
        Math.abs(x - track.x) <= track.halfWidth &&
        Math.abs(z) <= track.end &&
        !track.crossings.some((c) => Math.abs(z - c.z) <= c.half);
      this.report(onTrack ? "驶入自行车道" : "驶出练习道路");
      this.finished = true;
      return;
    }
    if (this.junctions) this.checkMovement(this.junctions);
    if (!this.free && this.lesson) this.checkLesson(this.lesson, dist);
    else if (!this.junctions) this.checkFreeTurn();
  }

  // Match a directed segment on the current road. At a junction the vehicle
  // may leave one segment before reaching the next. Keep the last approach
  // across that gap, but only judge transitions the graph actually connects.
  private checkMovement(junctions: Junctions) {
    if (this.free && this.time - this.turnTime > 3) this.errors = [];
    if (this.speed < 0) {
      this.approach = undefined;
      this.junctionEntry = undefined;
      return;
    }
    let matched: DirectedEdge | undefined;
    // A looping way can also have distant segments aligned with the car.
    let best = roadWidth(this.currentRoad) / 2 + 0.45;
    let alignment = 0;
    for (const s of this.net.nearby(this.p)) {
      if (s.road !== this.currentRoad) continue;
      const { ahead, right } = local(this.p, s.a, s.yaw);
      // Adjacent ring chords leave tiny projection gaps outside the centreline.
      const margin = !this.lesson && s.road.roundabout ? 0.3 : 0;
      if (
        ahead < -margin ||
        ahead > s.length + margin ||
        Math.abs(right) >= best
      )
        continue;
      const cosine = Math.cos(this.yaw - s.yaw);
      if (Math.abs(cosine) < 0.7) continue;
      matched = junctions.edge(s.road.id, s.i, cosine < 0);
      best = Math.abs(right);
      alignment = Math.abs(cosine);
    }
    if (!matched) {
      if (this.time - this.matchTime > approachGraceSeconds) {
        this.approach = undefined;
        this.junctionEntry = undefined;
      }
      return;
    }
    // Slow or interrupted turns may take several seconds after the map
    // first matches an exit. Only cancel once actually running straight.
    if (
      this.time >= this.cancelAt &&
      this.speed > 0 &&
      alignment > 0.985 &&
      Math.abs(this.steer) < 0.05
    ) {
      this.indicator = 0;
      this.cancelAt = Infinity;
    }
    this.matchTime = this.time;
    const prev = this.approach;
    if (this.junctionEntry) {
      const { edge } = this.junctionEntry;
      if (
        distance(this.p, edge.road.points[edge.i + Number(!edge.reverse)]!) > 6
      )
        this.junctionEntry = undefined;
    }
    if (this.free && prev && prev !== matched && this.speed > 0) {
      let action = junctions.movement(prev, matched);
      // A wide left turn can briefly project onto the straight exit or
      // the cross street's incoming arm. Keep the original approach and
      // indicator until the car actually takes an exit at that same node.
      if (this.junctionEntry?.edge.to === matched.from) {
        action = junctions.movement(this.junctionEntry.edge, matched);
        this.approachSignal = this.junctionEntry.signal;
      } else if (
        !this.lesson &&
        !this.junctionEntry &&
        !prev.road.roundabout &&
        (action === "straight" ||
          (prev.to === matched.to && prev.road !== matched.road)) &&
        junctions.at(prev.road.id, prev.i, prev.reverse)?.incoming === prev
      ) {
        this.junctionEntry = { edge: prev, signal: this.approachSignal };
      }
      // The centre of a car turning through a flared exit can skip the
      // last short chord of a ring. Accept only the actual exit edge of
      // this ring, within its mouth, never a nearby unrelated road.
      if (
        !this.lesson &&
        action === "unknown" &&
        prev.road.roundabout &&
        !matched.road.roundabout
      ) {
        const ring = junctions.rings.find(
          (r) => r.closed && r.ways.includes(prev.road.id),
        );
        if (
          ring?.exits.includes(matched) &&
          distance(
            this.p,
            matched.road.points[matched.i + Number(matched.reverse)]!,
          ) < 6
        )
          action = "ring-exit";
      }
      if (action === "left" || action === "right" || action === "ring-exit") {
        this.junctionEntry = undefined;
        const side = action === "left" ? -1 : 1;
        const label =
          action === "ring-exit" ? "驶出环岛" : side === 1 ? "右转" : "左转";
        this.onTurn?.(
          side,
          label,
          this.approachSignal === side && this.indicator === side,
        );
        if (!this.approachSignal)
          this.report(
            label +
              (this.indicator === side ? "转向灯开启过晚" : "前未打转向灯"),
          );
        else if (this.approachSignal !== side)
          this.report(label + "前打错了方向灯");
        else if (this.indicator !== side)
          this.report(label + "时未保持正确转向灯");
        this.turnTime = this.time;
        this.cancelAt = this.time + 2.5;
      }
    }
    // Sample before steering, including indicator changes while stopped.
    if (prev !== matched || alignment > 0.985)
      this.approachSignal = this.indicator;
    this.approach = matched;
  }

  private checkFreeTurn() {
    const near = this.net.junctions.some(
      (j) => Math.abs(j[0] - this.p[0]) < 20 && distance(j, this.p) < 20,
    );
    if (!near || (this.judge.turn && this.time - this.turnTime > 2.5)) {
      if (this.judge.turn) this.indicator = 0;
      this.entryYaw = undefined;
      this.judge = new TurnJudge();
    } else if (this.speed > 0 && !this.judge.turn) {
      this.entryYaw ??= this.yaw;
      const problem = this.judge.update(
        this.yaw,
        this.entryYaw,
        this.indicator,
      );
      if (this.judge.turn) this.turnTime = this.time;
      if (problem) this.report(problem);
    }
    if (this.time - this.turnTime > 3) this.errors = [];
  }

  private checkLesson(lesson: Lesson, dist: number) {
    const { control: c, target } = lesson;
    const pos = this.front(lesson);
    if (!this.crossed && pos.ahead < -3) this.stopped = false;
    if (!this.crossed && pos.ahead >= -3 && pos.ahead <= 0 && this.speed === 0)
      this.stopped = true;
    if (!this.crossed && pos.ahead > 0) {
      this.crossed = true;
      this.lane =
        Math.floor((pos.right - c.edge) / laneWidth(c.road)) + c.lanes;
      if (this.lane < 0 || this.lane >= c.lanes)
        this.report("从错误的车道进入路口");
      if (c.stop && !this.stopped) this.report("STOP 线前没有完全停稳");
      const phase = this.lessonPhase?.(this.time) ?? lightPhase(this.time);
      if (!c.stop && (phase === 0 || phase === 3)) this.report("红灯越线");
    }
    if (this.speed > 0) {
      const previousTurn = this.judge.turn;
      const problem = this.judge.update(this.yaw, c.yaw, this.indicator);
      if (!previousTurn && this.judge.turn)
        this.onTurn?.(this.judge.turn, this.judge.turn === 1 ? "右转" : "左转");
      if (problem) this.report(problem);
    }
    const exit = local(this.p, lesson.gate, lesson.yaw);
    const reached =
      exit.ahead >= 0 &&
      Math.abs(exit.right) <= lesson.half &&
      Math.cos(this.yaw - lesson.yaw) > 0.75;
    if (
      this.crossed &&
      (reached || dist > distance(c.point, lesson.gate) + 4)
    ) {
      if (!reached) this.report("没有驶入指定出口的正确行驶方向");
      const actual = this.judge.turn;
      if (actual !== target)
        this.report(
          "指令要求" + labels[target + 1] + "，本次" + labels[actual + 1],
        );
      const allowed = c.turn?.[this.lane]?.split(";");
      if (
        allowed &&
        !allowed.includes(["left", "through", "right"][actual + 1]!)
      )
        this.report("行驶方向与车道箭头不符");
      this.finished = true;
    }
  }
}
