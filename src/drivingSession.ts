import { AREA } from "./config.ts";
import { lightPhase, TurnJudge } from "./judge.ts";
import { labels, type Lesson } from "./lessons.ts";
import {
  clamp,
  distance,
  local,
  move,
  width,
  type Network,
  type Point,
  type Road,
} from "./roads.ts";

type Input = { up: boolean; down: boolean; brake: boolean; steering: number };

// One session per restart. The caller supplies simulation time and controls.
export class DrivingSession {
  private readonly net: Network;
  readonly lesson: Lesson;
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

  private steer = 0;
  private reverseLock = false;
  private judge = new TurnJudge();
  private entryYaw?: number;
  private turnTime = 0;
  private stopped = false;
  private lane = -1;

  constructor(net: Network, lesson: Lesson, free: boolean) {
    this.net = net;
    this.lesson = lesson;
    this.free = free;
    const c = lesson.control;
    this.currentRoad = c.road;
    this.yaw = c.yaw;
    this.p = move(
      c.point,
      c.yaw,
      -lesson.run,
      c.edge - width * (c.lanes - lesson.lane - 0.5),
    );
  }

  spawn(segment: Network["segments"][number], at: number) {
    this.currentRoad = segment.road;
    this.yaw = segment.yaw;
    this.p = move(
      segment.a,
      segment.yaw,
      clamp(at, 0, segment.length),
      ((segment.road.lanes - 1) * width) / 2,
    );
  }

  signal(direction: number) {
    this.indicator = this.indicator === direction ? 0 : direction;
  }

  private get front() {
    const c = this.lesson.control;
    return local(move(this.p, this.yaw, 2.14), c.point, c.yaw);
  }

  get remaining() {
    return Math.max(0, -this.front.ahead);
  }

  private report(error: string) {
    if (!this.errors.includes(error)) this.errors.push(error);
  }

  private drive(dt: number, input: Input) {
    const { up, down } = input;
    if (!down) this.reverseLock = false;
    if (down && this.speed > 0) this.reverseLock = true;
    const brake =
      input.brake || (down && this.reverseLock) || (up && this.speed < 0);
    if (brake || (!down && !up))
      this.speed =
        Math.sign(this.speed) *
        Math.max(0, Math.abs(this.speed) - dt * (brake ? 8 : 1.55));
    else this.speed = clamp(this.speed + dt * (up ? 3.6 : -2.7), -4, 13.8);
    this.time += dt;
    const turn = input.steering;
    this.steer += (turn - this.steer) * Math.min(1, dt * 10);
    this.yaw +=
      (this.speed * dt * this.steer) /
      Math.max(5.2, Math.abs(this.speed) * 0.95);
    this.p = move(this.p, this.yaw, this.speed * dt);
  }

  advance(dt: number, input: Input) {
    if (this.finished) return;
    this.drive(dt, input);
    const c = this.lesson.control;
    const dist = distance(this.p, c.point);
    const roadAtCar = this.net.nearest(
      this.p,
      this.free ? this.currentRoad : undefined,
    );
    if (roadAtCar.way) this.currentRoad = roadAtCar.way;
    if (
      roadAtCar.gap > 0.45 ||
      (!this.free && dist > this.lesson.run + 16) ||
      this.p[0] < (AREA.west - 12.13) * 72945 ||
      this.p[0] > (AREA.east - 12.13) * 72945 ||
      this.p[1] < (49.028 - AREA.north) * 111195 ||
      this.p[1] > (49.028 - AREA.south) * 111195
    ) {
      this.report("驶出练习道路");
      this.finished = true;
      return;
    }
    if (this.free) this.checkFreeTurn();
    else this.checkLesson(dist);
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

  private checkLesson(dist: number) {
    const { control: c, target } = this.lesson;
    const pos = this.front;
    if (!this.crossed && pos.ahead < -3) this.stopped = false;
    if (!this.crossed && pos.ahead >= -3 && pos.ahead <= 0 && this.speed === 0)
      this.stopped = true;
    if (!this.crossed && pos.ahead > 0) {
      this.crossed = true;
      this.lane = Math.floor((pos.right - c.edge) / width) + c.lanes;
      if (this.lane < 0 || this.lane >= c.lanes)
        this.report("从错误的车道进入路口");
      if (c.stop && !this.stopped) this.report("STOP 线前没有完全停稳");
      const phase = lightPhase(this.time);
      if (!c.stop && (phase === 0 || phase === 3)) this.report("红灯越线");
    }
    if (this.speed > 0) {
      const problem = this.judge.update(this.yaw, c.yaw, this.indicator);
      if (problem) this.report(problem);
    }
    const exit = local(this.p, this.lesson.gate, this.lesson.yaw);
    const reached =
      exit.ahead >= 0 &&
      Math.abs(exit.right) <= this.lesson.half &&
      Math.cos(this.yaw - this.lesson.yaw) > 0.75;
    if (
      this.crossed &&
      (reached || dist > distance(c.point, this.lesson.gate) + 4)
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
