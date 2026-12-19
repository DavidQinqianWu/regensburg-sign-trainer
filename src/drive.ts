import { approachMap, shapes } from "./approaches.ts";
import { roadWidth } from "./lanes.ts";
import { createScene } from "./scene.ts";
import {
  clamp,
  distance,
  local,
  mapPoint,
  move,
  roadNetwork,
  type Point,
} from "./roads.ts";
import { DrivingSession, drivingInput } from "./drivingSession.ts";
import { buildLessons, exitSignal, labels } from "./lessons.ts";
import { CAR_LENGTH } from "./config.ts";
import { SIGN_TYPES } from "./signs.ts";
import { loadSnapshot } from "./snapshot.ts";
import { buildControlGroups } from "./controlGroups.ts";
import {
  createSignalCycle,
  signalStatus,
  type SignalCycle,
} from "./signalCycle.ts";
import { createScenario } from "./scenario.ts";
import { createTrafficSimulation } from "./trafficSimulation.ts";
import {
  createExaminer,
  viewFor,
  views,
  type Frame,
  type Examiner,
} from "./examiner.ts";
import { driveOptions, installOptions } from "./driveOptions.ts";
import { inferredMarkers } from "./signInference.ts";
import { validateCity } from "./validation.ts";
import {
  createExamNavigator,
  examRoutes,
  speakInstruction,
  stopInstruction,
  type ExamNavigator,
  type ExamStep,
} from "./examRoute.ts";
import { showReport, lastExam } from "./report.ts";
const el = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const options = driveOptions(params);
const { mode, topic, seed } = options;
const exam = mode === "exam",
  familiar = mode === "familiar";
const lessonMode = mode === "training" && topic === "lesson";
const { city: data, traffic, version } = await loadSnapshot();
const net = roadNetwork(data),
  model = approachMap(data, traffic);
const { junctions, preview } = model;
const controls = buildControlGroups(model, traffic);
const cycle = createSignalCycle(controls, seed);
const report = exam
  ? validateCity(data, traffic, version, model, controls, cycle)
  : undefined;
const routes = report ? examRoutes(model, report, seed) : [];
const route = routes.find((r) => r.id === options.route) ?? routes[0];
if (exam && !route) {
  el("instruction").textContent = "当前版本没有通过检查的路线";
  el("options").hidden = true;
  el("mode").onchange = () => (location.search = "?mode=training");
  throw Error("No validated exam route");
}
const scenario =
  topic === "lesson"
    ? undefined
    : createScenario(model, traffic, { version, kind: topic, seed });
const target =
  scenario && scenario.kind !== "works"
    ? junctions.at(scenario.way, scenario.segment, scenario.reverse)
    : undefined;
const exits = target ? model.branches(target) : [];
const destination = exits.find(
  (b) =>
    b.label ===
    {
      roundabout: "出口 2",
      merge: "汇入",
      "right-before-left": "直行",
      works: "",
      lesson: "",
    }[topic],
)?.edge;
const signs = [
  ...traffic.signs.filter((s) => !scenario?.hiddenSignIds.includes(s.id)),
  ...(options.inferred ? inferredMarkers(model, traffic) : []),
  ...(scenario?.signs ?? []),
];
const scene = await createScene(
  el("world") as HTMLCanvasElement,
  net,
  { ...traffic, signs },
  scenario,
);
const lessons = buildLessons(net);
const select = el("source") as HTMLSelectElement;
lessons.forEach(({ control, target }, i) =>
  select.add(
    new Option(
      i + 1 + ". " + control.road.name + " · " + labels[target + 1],
      String(i),
    ),
  ),
);
const keys = new Set<string>();
const radar = (el("radar") as HTMLCanvasElement).getContext("2d")!;
const link = el("original") as HTMLAnchorElement;
const byRoad = new Map(data.roads.map((r) => [r.id, r]));
let session: DrivingSession,
  examiner: Examiner,
  sim: ReturnType<typeof createTrafficSimulation>;
let navigator: ExamNavigator | undefined, nav: ExamStep | undefined;
let previewEdge: DrivingSession["currentEdge"];
let nextJunction: ReturnType<typeof preview>;
let index = options.lesson,
  paused = false,
  hint = false,
  finished = false;
let replay: { playing: boolean; t: number; index: number } | undefined;
let photo: (typeof scene.signs)[number] | undefined;
let completed = false;
let lastSpoken = "";
function showPhoto(q: typeof photo) {
  photo = q;
  link.hidden = exam || q?.direction !== "camera";
  if (q) link.href = "?quiz&id=" + q.id;
  const panel = el("focus-sign");
  panel.replaceChildren();
  if (exam) return;
  for (const code of q?.stack ?? [
    q?.code ?? (lessonMode && session.lesson.control.stop ? "206" : ""),
  ]) {
    const face = scene.faces.get(code);
    if (face) panel.append(face);
  }
}
function instruction() {
  if (nav) return nav.instruction;
  if (scenario) return scenario.instruction;
  if (lessonMode)
    return labels[session.lesson.target + 1] + " → " + session.lesson.name;
  if (session.currentEdge !== previewEdge) {
    previewEdge = session.currentEdge;
    nextJunction = previewEdge && preview(previewEdge);
  }
  const metres = nextJunction?.remaining(session.p) ?? Infinity;
  return session.currentRoad.roundabout
    ? "自由驾驶 · 环岛"
    : nextJunction && metres < 150
      ? "前方约 " +
        Math.round(metres) +
        " m · " +
        shapes[nextJunction.junction.kind]
      : "自由驾驶";
}
function startParams() {
  if (route) return route.start;
  if (scenario) return scenario;
  if (!familiar || !params.has("way")) return;
  return {
    way: Number(params.get("way")),
    segment: Number(params.get("segment")),
    reverse: params.get("reverse") === "1",
    at: Number.isFinite(Number(params.get("at")))
      ? Number(params.get("at"))
      : 0,
  };
}
let activeCycle: SignalCycle;
let downstream: ReturnType<typeof exitSignal>;
let started = false,
  enteredRing = false,
  passedTarget = false;
function scenarioDone() {
  const edge = session.currentEdge;
  if (!scenario || session.speed <= 0 || !edge) return false;
  if (scenario.kind === "works") {
    const a = edge.road.points[edge.i]!;
    if (
      edge.road.id !== scenario.way ||
      edge.i !== scenario.segment ||
      edge.reverse
    )
      return false;
    return distance(a, session.p) > scenario.endsAt! + 5;
  }
  if (!destination) return false;
  if (edge.road.roundabout) enteredRing = true;
  if (
    !passedTarget &&
    exits.some((b) => b.edge === edge) &&
    (topic !== "roundabout" || enteredRing)
  ) {
    passedTarget = true;
    if (destination !== edge)
      examiner.log("没有驶入指定出口", scenario.instruction);
    else examiner.log("已驶入指定出口", scenario.instruction, "info");
  }
  return (
    passedTarget &&
    distance(
      destination.road.points[destination.i + Number(destination.reverse)]!,
      session.p,
    ) > 8
  );
}
function reset(i: number) {
  stopInstruction();
  index = i % lessons.length;
  const lesson = lessons[index]!;
  previewEdge = nextJunction = nav = navigator = replay = undefined;
  session = new DrivingSession(net, lesson, !lessonMode, junctions);
  const start = startParams();
  if (start) {
    const s = net.segments.find(
      (s) => s.road.id === start.way && s.i === start.segment,
    );
    if (
      s &&
      !s.road.tunnel &&
      junctions.edge(start.way, start.segment, start.reverse)
    )
      session.spawn(s, start.at, start.reverse);
    else {
      location.replace("?map");
      return;
    }
  }
  if (report && route) {
    navigator = createExamNavigator(model, report, route);
    nav = navigator.update(route.path[0], session.p);
  }
  const control = lesson.control;
  downstream = lessonMode ? exitSignal(net, lesson) : undefined;
  activeCycle =
    lessonMode && !control.stop
      ? createSignalCycle(controls, seed, { ...control, exit: downstream })
      : cycle;
  session.lessonPhase = (t) =>
    activeCycle.forControl(
      control.node,
      control.road.id,
      control.yaw,
      t,
      lesson.lane,
    );
  examiner = createExaminer(session, controls, activeCycle, {
    scoreSpeed: options.scoreSpeed,
    scenario,
    approach: target?.incoming,
  });
  sim = createTrafficSimulation(model, controls, activeCycle, {
    seed,
    density: options.density,
    scenario,
    hazard: options.hazard,
  });
  lastSpoken = "";
  paused = hint = finished = completed = false;
  started = !scenario && !exam;
  enteredRing = passedTarget = false;
  keys.clear();
  el("progress").hidden = !lessonMode;
  el("mode-caption").textContent = exam
    ? "模拟路线 · 起步后计时"
    : scenario
      ? "场景 " + seed + " · 起步后计时"
      : familiar
        ? options.inferred
          ? "推断补牌已开"
          : "仅显示采集记录"
        : "模拟信号与停车线";
  el("pick-road").hidden = exam || !!scenario;
  el("hint").hidden = exam;
  el("skip").hidden = !lessonMode;
  select.hidden = !!start;
  select.value = String(index);
  el("round").textContent = lessonMode
    ? index + 1 + " / " + lessons.length
    : (route?.title ?? "");
  el("overlay").hidden = true;
  el("playback").hidden = true;
  el("pause").textContent = "Ⅱ";
  showPhoto(
    lessonMode
      ? signs.find(
          (q) =>
            q.direction === "camera" &&
            q.candidateWay === lesson.id &&
            distance(mapPoint(q), lesson.control.point) < 12 &&
            Math.cos(((q.heading ?? 0) * Math.PI) / 180 - lesson.control.yaw) >
              0.8,
        )
      : undefined,
  );
  session.advance(0, { up: false, down: false, brake: false, steering: 0 });
  sim.step(0, session);
  examiner.step(keys, sim, instruction());
  display();
}
function pause() {
  if (replay || finished) return;
  if (paused) {
    paused = false;
    el("overlay").hidden = true;
    el("pause").textContent = "Ⅱ";
    return;
  }
  paused = true;
  keys.clear();
  stopInstruction();
  el("pause").textContent = "▷";
  el("overlay").hidden = false;
  el("report").hidden = el("review").hidden = true;
  el("headline").parentElement!.classList.remove("error");
  el("headline").textContent = "已暂停";
  el("retry").hidden = false;
  el("summary").textContent = session.currentRoad.name || "连接道路";
  el("reason").textContent =
    "方向键驾驶，空格刹车，Q / E 打灯。按住 A / S / D 看后视镜，Z / C 过肩观察。";
  el("advice").textContent =
    "观察键只记录模拟动作。信号周期和动态交通均为模拟。";
  el("continue").textContent = "继续驾驶";
}
function runId() {
  const url = new URLSearchParams(location.search);
  url.set("mode", mode);
  url.set("seed", String(seed));
  url.set("lesson", String(index));
  if (route) url.set("route", route.id);
  return "?" + url;
}
function finish() {
  if (finished || replay) return;
  finished = paused = true;
  stopInstruction();
  examiner.step(keys, sim, instruction(), !nav?.offRoute, true);
  keys.clear();
  el("overlay").hidden = false;
  el("pause").textContent = "▷";
  showReport(
    examiner,
    { mode, version, id: runId(), seed, completed, save: !familiar },
    beginReplay,
  );
  el("continue").textContent = lessonMode ? "下一路口" : "重新驾驶";
  el("retry").hidden = !lessonMode;
}
const seek = el("seek") as HTMLInputElement;
const sideView = el("replay-side");
sideView.onclick = () => {
  if (!replay) return;
  sideView.setAttribute(
    "aria-pressed",
    String(sideView.getAttribute("aria-pressed") !== "true"),
  );
  playback(0);
};
function beginReplay(at = 0) {
  seek.max = String(examiner.frames.length - 1);
  replay = { playing: true, t: Math.max(0, at - 2.5), index: 0 };
  el("overlay").hidden = true;
  el("playback").hidden = false;
  el("drive").classList.add("replaying");
  el("play").textContent = "暂停";
  playback(0);
}
function playback(dt: number) {
  if (!replay) return;
  const frames = examiner.frames;
  if (replay.playing) replay.t += dt;
  while (
    replay.index + 1 < frames.length &&
    frames[replay.index + 1]!.t <= replay.t
  )
    replay.index++;
  if (replay.index === frames.length - 1) {
    replay.playing = false;
    el("play").textContent = "重播";
  }
  const frame = frames[replay.index]!;
  seek.value = String(replay.index);
  el("elapsed").textContent = frame.t.toFixed(1) + " s";
  display(frame);
}
el("play").onclick = () => {
  if (!replay) return;
  if (replay.index === examiner.frames.length - 1) {
    beginReplay();
    return;
  }
  replay.playing = !replay.playing;
  el("play").textContent = replay.playing ? "暂停" : "继续";
};
seek.oninput = () => {
  if (!replay) return;
  replay.index = Number(seek.value);
  replay.t = examiner.frames[replay.index]!.t;
  replay.playing = false;
  el("play").textContent = "继续";
  playback(0);
};
function exitReplay() {
  replay = undefined;
  sideView.setAttribute("aria-pressed", "false");
  el("drive").classList.remove("replaying");
  el("playback").hidden = true;
  el("overlay").hidden = false;
}
el("exit-replay").onclick = exitReplay;
function signal(direction: number) {
  if (!paused) {
    session.signal(direction);
    examiner.step(keys, sim, instruction(), !nav?.offRoute);
  }
}
el("left").onclick = () => signal(-1);
el("right").onclick = () => signal(1);
el("restart").onclick = el("retry").onclick = () => {
  if (!replay) reset(index);
};
el("skip").onclick = () => reset(index + 1);
el("pause").onclick = pause;
el("end").onclick = finish;
el("continue").onclick = () =>
  finished ? reset(index + Number(lessonMode)) : pause();
el("hint").onclick = () => {
  if (!exam) hint = !hint;
};
select.onchange = () => {
  reset(+select.value);
  select.blur();
};
installOptions(
  options,
  routes,
  () => {
    if (paused) return false;
    paused = true;
    keys.clear();
    stopInstruction();
    return true;
  },
  () => {
    paused = false;
    lastSpoken = "";
  },
);
lastExam(el("preferences"));
const buttons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-key]"),
);
function key(code: string, down: boolean) {
  if (paused) return;
  if (down) keys.add(code);
  else keys.delete(code);
  examiner.step(keys, sim, instruction(), !nav?.offRoute);
}
for (const button of buttons) {
  button.onpointerdown = (e) => {
    button.setPointerCapture(e.pointerId);
    key(button.dataset.key!, true);
  };
  button.onlostpointercapture = () => key(button.dataset.key!, false);
  button.oncontextmenu = (e) => e.preventDefault();
}
window.onkeydown = (e) => {
  if (
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    e.target instanceof HTMLSelectElement ||
    document.querySelector("dialog[open]")
  )
    return;
  if (replay) {
    if (e.code === "Escape") exitReplay();
    return;
  }
  if (e.code.startsWith("Arrow") || e.code === "Space" || views[e.code]) {
    e.preventDefault();
    if (!e.repeat) key(e.code, true);
    return;
  }
  if (e.repeat) return;
  switch (e.code) {
    case "KeyQ":
      if (!paused) keys.add(e.code);
      signal(-1);
      break;
    case "KeyE":
      if (!paused) keys.add(e.code);
      signal(1);
      break;
    case "KeyP":
    case "Escape":
      pause();
      break;
    case "KeyH":
      if (!exam) hint = !hint;
      break;
    case "KeyR":
      reset(index);
      break;
  }
};
window.onkeyup = (e) => {
  if (keys.has(e.code)) key(e.code, false);
};
window.onblur = () => {
  keys.clear();
  if (!paused && (session.speed !== 0 || started)) pause();
  if (replay) replay.playing = false;
};
let radarOrigin: Point | undefined;
let radarRoads = net.segments;
function drawMap(p: Point, yaw: number, lesson: DrivingSession["lesson"]) {
  if (!radarOrigin || distance(radarOrigin, p) > 50) {
    radarOrigin = p;
    radarRoads = net.segments.filter((s) => distance(p, s.a) < 220 + s.length);
  }
  radar.fillStyle = "#23364a";
  radar.fillRect(0, 0, 360, 360);
  radar.save();
  radar.translate(180, 222);
  radar.rotate(-yaw);
  radar.scale(2, 2);
  radar.translate(-p[0], -p[1]);
  radar.lineCap = "round";
  for (const s of radarRoads) {
    if (
      Math.abs(s.a[0] - p[0]) > 150 + s.length ||
      Math.abs(s.a[1] - p[1]) > 150 + s.length
    )
      continue;
    radar.strokeStyle = "#708298";
    radar.lineWidth = roadWidth(s.road);
    radar.beginPath();
    radar.moveTo(...s.a);
    radar.lineTo(...s.b);
    radar.stroke();
  }
  if (lessonMode) {
    radar.fillStyle = "#ffd154";
    radar.beginPath();
    radar.arc(...lesson.control.point, 4, 0, 2 * Math.PI);
    radar.fill();
    radar.strokeStyle = "#59ffc5";
    radar.lineWidth = 3;
    radar.beginPath();
    radar.moveTo(...move(lesson.gate, lesson.yaw, 0, -lesson.half));
    radar.lineTo(...move(lesson.gate, lesson.yaw, 0, lesson.half));
    radar.stroke();
  }
  radar.restore();
  radar.beginPath();
  radar.moveTo(180, 198);
  radar.lineTo(162, 240);
  radar.lineTo(180, 233);
  radar.lineTo(198, 240);
  radar.closePath();
  radar.fillStyle = "#3296ff";
  radar.strokeStyle = "white";
  radar.lineWidth = 4;
  radar.fill();
  radar.stroke();
}

function display(frame?: Frame) {
  const { lesson, currentEdge } = session;
  const { p, yaw, speed, indicator } = frame ?? session;
  const currentRoad = frame ? byRoad.get(frame.way)! : session.currentRoad;
  const time = frame?.t ?? session.time;
  const view =
    frame && sideView.getAttribute("aria-pressed") === "true"
      ? "side"
      : (frame?.view ?? viewFor(keys));
  const pressed = frame ? new Set(frame.keys.split(" ")) : keys;
  const blink = time % 0.8 < 0.42;
  const { control: c } = lesson;
  const remain = session.remaining;
  if (lessonMode && !c.stop) {
    const front = move(p, yaw, CAR_LENGTH / 2);
    const passed = frame
      ? local(front, c.point, c.yaw).ahead > 0
      : session.crossed;
    const signal = passed ? downstream : c;
    const status =
      signal && local(front, signal.point, signal.yaw).ahead <= 0
        ? signalStatus(activeCycle, signal, time)
        : undefined;
    const caption = el("mode-caption");
    const phase = status && ["红灯", "黄灯", "绿灯", "红黄灯"][status.phase];
    const label = status
      ? "模拟" +
        (passed ? "出口" : "入口") +
        "灯 · " +
        phase +
        (status.remaining ? " " + status.remaining + " 秒" : "")
      : "模拟信号与停车线";
    if (caption.textContent !== label) caption.textContent = label;
  }
  scene.render(
    frame ?? session.pose(drivingInput(keys)),
    blink ? indicator : 0,
    currentRoad,
    time,
    view,
    frame?.actors ?? sim.actors,
    activeCycle,
  );
  if (!lessonMode && !exam && !frame) {
    const q = scene.signs
      .filter((q) => {
        const { ahead, right } = local(mapPoint(q), p, yaw);
        return (
          q.heading !== null &&
          q.code &&
          scene.faces.has(q.code) &&
          ahead > 0 &&
          ahead < 35 &&
          Math.abs(right) < 10 &&
          (q.candidateWay === currentRoad.id ||
            q.match?.alternatives.includes(currentRoad.id)) &&
          (!currentEdge || q.match?.reverse === currentEdge.reverse) &&
          Math.cos((q.heading * Math.PI) / 180 - yaw) > 0.8
        );
      })
      .sort((a, b) => distance(mapPoint(a), p) - distance(mapPoint(b), p))[0];
    if (photo !== q) showPhoto(q);
  }
  el("instruction").textContent = frame?.instruction ?? instruction();
  el("distance").textContent =
    !frame && lessonMode
      ? session.crossed
        ? "路口内"
        : Math.ceil(remain) + " m 至停止线"
      : currentRoad.name ||
        (currentRoad.kind === "motorway_link" ? "高速匝道" : "连接道路");
  el("progress").style.setProperty(
    "--done",
    clamp(1 - remain / lesson.run, 0, 1) * 100 + "%",
  );
  el("speed").textContent = String(Math.round(Math.abs(speed) * 3.6));
  el("meter").style.width = (Math.abs(speed) / 13.8) * 100 + "%";
  el("gear").textContent = speed < 0 ? "R" : "D";
  for (const [i, id] of ["left", "right"].entries()) {
    const on = indicator === i * 2 - 1;
    el(id).classList.toggle("on", on);
    el(id).classList.toggle("flash", on && blink);
  }
  const sign = photo
    ? (SIGN_TYPES.find((s) => s.code === photo?.code)?.zh ?? "路牌信息待核实") +
      "。"
    : "";
  const errors =
    (exam || !options.feedback) && !frame
      ? []
      : examiner.findings.filter(
          (e) => e.t <= time && time - e.t < 3 && e.kind === "error",
        );
  const cue = lessonMode
    ? (c.stop
        ? "模拟 STOP · 线前完全停稳。"
        : "模拟信号 · 留意停止线和灯色。") + "小地图绿线为目标出口。"
    : scenario
      ? "注意观察路口和周边来车。"
      : "路口转弯前按 Q / E 打灯。";
  el("notice").textContent =
    errors.map((e) => e.message).join("\n") ||
    (hint && !exam ? sign + cue : "");
  el("notice").classList.toggle("error", !!errors.length);
  el("focus-sign").hidden =
    exam ||
    !!frame ||
    view !== "chase" ||
    (lessonMode && (session.crossed || remain > 28));
  buttons.forEach((b) =>
    b.classList.toggle("down", pressed.has(b.dataset.key!)),
  );
  drawMap(p, yaw, lesson);
}
let last = performance.now();
function frame(now: number) {
  let dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  if (replay) playback(dt);
  if (!started && (keys.has("ArrowUp") || keys.has("ArrowDown"))) {
    started = true;
    el("mode-caption").textContent = exam
      ? "模拟路线 · 德语指令"
      : "场景 " + seed + " · 模拟交通";
  }
  while (started && dt > 0 && !paused) {
    const step = Math.min(1 / 60, dt);
    examiner.setAssess(!nav?.offRoute);
    session.advance(step, drivingInput(keys));
    sim.step(step, session);
    if (navigator) {
      nav = navigator.update(session.currentEdge, session.p);
      if (nav.rerouted) examiner.log("已重新规划路线", "偏离指令路线", "info");
      if (nav.offRoute && lastSpoken !== nav.instruction)
        examiner.log("离开已验证路线", "无法安全重规划", "skip");
      if (options.voice && lastSpoken !== nav.instruction)
        speakInstruction(nav.instruction);
      lastSpoken = nav.instruction;
    }
    examiner.step(keys, sim, instruction(), !nav?.offRoute);
    completed =
      !!nav?.finished ||
      (lessonMode && session.finished && session.crossed) ||
      scenarioDone();
    if (session.finished || completed) {
      display();
      finish();
    }
    dt -= step;
  }
  if (!paused) display();
  requestAnimationFrame(frame);
}
reset(index);
requestAnimationFrame(frame);
