import { shapes } from "#core/algorithms/roads/approaches.ts";
import { laneWidth, roadWidth } from "#core/algorithms/roads/lanes.ts";
import {
  distance,
  local,
  mapPoint,
  move,
  placeOf,
} from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { createScene } from "../../rendering/scene.ts";
import {
  DrivingSession,
  drivingInput,
  topSpeed,
} from "#core/algorithms/driving/drivingSession.ts";
import { CAR_LENGTH } from "#core/config.ts";
import { signLabel } from "#core/data/signs.ts";
import { loadRegensburg, loadLandscape, loadSurroundings } from "#core/regensburg/city.ts";
import { placeLabel, places, placeStart } from "#core/regensburg/places.ts";
import { nextControl, roadGuide } from "#core/regensburg/guide.ts";
import { landmarkGuide } from "#core/regensburg/landmarkGuide.ts";
import { createWayfinder } from "#core/regensburg/wayfinder.ts";
import {
  nextSeed,
  practiceClock,
  readRun,
  runParams,
  signalSeed,
} from "#core/practice/practiceRun.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import {
  createSignalCycle,
  signalStatus,
} from "#core/algorithms/traffic/signalCycle.ts";
import { createTrafficSimulation } from "#core/algorithms/traffic/trafficSimulation.ts";
import {
  createExaminer,
  speedWarning,
  visibleErrors,
  driverLook,
  type Frame,
  type Examiner,
} from "#core/algorithms/assessment/examiner.ts";
import {
  driveOptions,
  installOptions,
  installSensitivity,
  showRunControls,
} from "./driveOptions.ts";
import { mouseLook } from "./mouseLook.ts";
import { observationCue } from "#core/algorithms/assessment/observation.ts";
import { createNamePlan } from "#core/regensburg/nameSigns.ts";
import type { PlacedSign } from "#core/regensburg/signPlan.ts";
import { driveKeyboard } from "./keyboard.ts";
import { lookGuide } from "./lookGuide.ts";
import { showReport } from "./report.ts";

const el = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const options = driveOptions(params);
const [map, surroundings, landscape] = await Promise.all([
  loadRegensburg(),
  loadSurroundings(),
  loadLandscape(),
]);
const { city, traffic, version, net, model } = map;
const { junctions, preview } = model;
const controls = buildControlGroups(model, traffic, true);
const known = (id: string) => placeStart(net, id) !== undefined;
const requested = params.get("street");
const street = requested && known(requested) ? requested : places[0]!.id;
const restored = readRun(params, version, known);
const run = restored ?? { street, density: options.density, seed: nextSeed() };
const start = placeStart(net, street)!;
const label = (id: string) => (known(id) ? placeLabel(net, id) : "");
const activeCycle = createSignalCycle(controls, signalSeed, undefined, true);
const names = surroundings && createNamePlan(map, surroundings);
const scene = await createScene(
  el("world") as HTMLCanvasElement,
  map,
  activeCycle,
  surroundings,
  names,
  landscape,
);
const guide = roadGuide(model);
const journey = places.find((p) => p.id === street)?.journey;
const wayfinder = journey && createWayfinder(map, journey);
const landmarkAhead = surroundings && landmarkGuide(surroundings);
const keys = new Set<string>();
const keyboard = driveKeyboard();
const showLookGuide = lookGuide(el("look-guide"));
const radar = (el("radar") as HTMLCanvasElement).getContext("2d")!;
const byRoad = new Map(city.roads.map((r) => [r.id, r]));
let session: DrivingSession,
  examiner: Examiner,
  sim: ReturnType<typeof createTrafficSimulation>;
let previewEdge: DrivingSession["currentEdge"];
let nextJunction: ReturnType<typeof preview>;
let paused = false,
  hint = false,
  finished = false;
let replay: { playing: boolean; t: number; index: number } | undefined;
const mouse = mouseLook(
  el("world") as HTMLCanvasElement,
  el("mouse-look"),
  () => !paused && !replay,
  installSensitivity(),
);
const origins: Record<PlacedSign["origin"], string> = {
  photo: "来源：街景照片识别",
  osm: "来源：地图上标注",
  inferred: "来源：AI 按交通法推理，现场可能不同",
};
let photo: (typeof scene.signs)[number] | undefined;
function showPhoto(q: typeof photo) {
  photo = q;
  const panel = el("focus-sign");
  panel.replaceChildren();
  for (const code of q?.stack ?? [q?.code ?? ""]) {
    const face = scene.faces.get(code);
    if (face) panel.append(face);
  }
}
// StVO § 20: pass a standing bus with care, and let it leave its stop.
function busNotice() {
  for (const a of sim.actors) {
    if (!a.atStop || Math.cos(a.yaw - session.yaw) < 0.7) continue;
    const { ahead, right } = local(a.p, session.p, session.yaw);
    if (ahead < 4 || ahead > 45 || Math.abs(right) > 6) continue;
    return a.indicator < 0 ? "公交车打左灯，准备离站：减速，让它先走。" : "公交车正在停站：慢慢靠近，超过时留足横向距离，留意下车的人。";
  }
  return "";
}
function instruction() {
  if (session.currentEdge !== previewEdge) {
    previewEdge = session.currentEdge;
    nextJunction = previewEdge && preview(previewEdge);
  }
  const metres = nextJunction?.remaining(session.p) ?? Infinity;
  return session.currentRoad.roundabout
    ? "环岛内"
    : nextJunction
      ? "前方约 " +
        Math.max(0, Math.round(metres)) +
        " m · " +
        shapes[nextJunction.junction.kind]
      : previewEdge
        ? "前方没有路口"
        : "路口内";
}

function runLink(query: URLSearchParams) {
  query.set("feedback", options.feedback ? "1" : "0");
  query.set("view", driverView ? "driver" : "chase");
  return "?" + query;
}

let advanceClock = practiceClock();
function reset(shuffle = false) {
  mouse.stop();
  if (shuffle && run.density) run.seed = nextSeed(run.seed);
  history.replaceState(null, "", runLink(runParams(run, version)));
  advanceClock = practiceClock();
  last = performance.now();
  previewEdge = nextJunction = replay = undefined;
  session = new DrivingSession(net, undefined, true, junctions);
  const s = net.segments.find(
    (s) => s.road.id === start.way && s.i === start.segment,
  )!;
  session.spawn(s, start.at, start.reverse);
  examiner = createExaminer(session, controls, activeCycle, {
    scoreSpeed: true,
    mouseLook: () => mouse.look,
    limitAt: map.scoredLimit,
  });
  sim = createTrafficSimulation(model, controls, activeCycle, {
    ...run,
    open: { height: net.height, paved: net.paved, stops: names?.busStops },
  });
  scene.relocate();
  paused = hint = finished = false;
  keys.clear();
  keyboard.clear();
  el("overlay").hidden = true;
  el("report").replaceChildren();
  el("playback").hidden = true;
  el("drive").classList.remove("replaying");
  sideView.setAttribute("aria-pressed", "false");
  el("shuffle").hidden = !run.density;
  el("pause").textContent = "Ⅱ";
  showPhoto(undefined);
  session.advance(0, drivingInput(keys));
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
  mouse.stop();
  keys.clear();
  keyboard.clear();

  el("pause").textContent = "▷";
  el("overlay").hidden = false;
  el("report").hidden = el("review").hidden = true;
  el("headline").parentElement!.classList.remove("error");
  el("headline").textContent = "已暂停";
  showRunControls(run, version, runLink, label);
  el("summary").textContent = session.currentRoad.name || "连接道路";
  el("reason").textContent =
    "W / A / S / D 驾驶，空格刹车，Q / E 打灯。单击路面后移动鼠标，先看外后视镜，再继续转头过肩看。单击回正，Esc 退出。V 切换视角。";
  el("advice").textContent =
    "同题重练会从原起点恢复信号和车流。观察记录只反映模拟动作。";
  el("continue").hidden = false;
  el("headline").parentElement!.scrollTop = 0;
}
function finish() {
  if (finished || replay) return;
  finished = paused = true;
  examiner.step(keys, sim, instruction(), true, true);
  mouse.stop();
  keys.clear();
  keyboard.clear();
  el("overlay").hidden = false;
  el("pause").textContent = "▷";
  showReport(examiner, version, beginReplay);
  el("continue").hidden = true;
  showRunControls(run, version, runLink, label);
  el("headline").parentElement!.scrollTop = 0;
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
    examiner.step(keys, sim, instruction());
  }
}
el("left").onclick = () => signal(-1);
el("right").onclick = () => signal(1);
el("restart").onclick = el("retry").onclick = () => reset();
el("shuffle").onclick = () => reset(true);
el("pause").onclick = pause;
el("end").onclick = finish;
el("continue").onclick = pause;
// The real street at this very spot, to compare by eye.
el("photo").onclick = () => {
  const { lat, lng } = placeOf(session.p);
  const heading = Math.round(((session.yaw * 180) / Math.PI + 360) % 360);
  window.open(
    `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}&heading=${heading}`,
    "_blank",
    "noopener",
  );
};
el("hint").onclick = () => {
  hint = !hint;
};
installOptions(
  options,
  () => {
    if (paused) return false;
    paused = true;
    mouse.stop();
    keys.clear();
    keyboard.clear();
    return true;
  },
  () => {
    paused = false;
  },
);
const cameraButton = el("camera");
let driverView = options.driverView;
function cameraLabel() {
  cameraButton.setAttribute("aria-pressed", String(driverView));
  cameraButton.querySelector("span")!.textContent = driverView
    ? "车内 V"
    : "跟车 V";
}
cameraLabel();
function toggleCamera() {
  mouse.stop();
  driverView = !driverView;
  cameraLabel();
  if (replay) playback(0);
}
cameraButton.onclick = toggleCamera;
const buttons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-key]"),
);
function key(code: string, down: boolean) {
  if (paused) return;
  if (down) keys.add(code);
  else keys.delete(code);
  examiner.step(keys, sim, instruction());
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
  if (e.code === "Escape" && mouse.look) {
    mouse.stop();
    return;
  }
  if (e.code === "KeyV" && !e.repeat) {
    toggleCamera();
    return;
  }
  if (replay && e.code !== "KeyR" && e.code !== "KeyN") {
    if (e.code === "Escape") exitReplay();
    return;
  }
  const control = keyboard.control(e.code);
  if (control) {
    e.preventDefault();
    if (!e.repeat && !paused) {
      keyboard.press(e.code);
      key(control, true);
    }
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
      hint = !hint;
      break;
    case "KeyR":
      reset();
      break;
    case "KeyN":
      if (run.density) reset(true);
      break;
  }
};
window.onkeyup = (e) => {
  // Q and E are recorded as held keys but are not driving controls.
  const control = keyboard.control(e.code)
    ? keyboard.release(e.code)
    : e.code;
  if (control && keys.has(control)) key(control, false);
};
window.onblur = () => {
  mouse.stop();
  keys.clear();
  keyboard.clear();
  if (
    !paused &&
    (session.speed !== 0 || session.pose(drivingInput(keys)).travel !== 0)
  )
    pause();
  if (replay) {
    replay.playing = false;
    el("play").textContent = "继续";
  }
};
const minorRoad = new Set(["service", "track", "living_street"]);
function drawMap(p: Point, yaw: number, path: Point[], pace: number) {
  // Look further ahead at speed.
  const zoom = 2 / (1 + Math.max(0, pace - 9) / 14);
  const reach = 285 / zoom;
  radar.fillStyle = "#23364a";
  radar.fillRect(0, 0, 360, 360);
  radar.save();
  radar.translate(180, 222);
  radar.rotate(-yaw);
  radar.scale(zoom, zoom);
  radar.translate(-p[0], -p[1]);
  radar.lineCap = "round";
  const drawn = new Set<(typeof net.segments)[number]>();
  for (let x = -reach; x < reach + 100; x += 100)
    for (let z = -reach; z < reach + 100; z += 100)
      for (const s of net.nearby([p[0] + x, p[1] + z])) drawn.add(s);
  const layers = [...drawn].sort(
    (a, b) => Number(!!a.road.trafficSource) - Number(!!b.road.trafficSource),
  );
  for (const s of layers) {
    radar.strokeStyle = minorRoad.has(s.road.kind ?? "") ? "#4d6075" : "#8294a8";
    radar.lineWidth = Math.max(3 / zoom, roadWidth(s.road));
    radar.beginPath();
    radar.moveTo(...s.a);
    radar.lineTo(...s.b);
    radar.stroke();
  }

  if (path.length) {
    radar.strokeStyle = "#59ffc5";
    radar.lineWidth = 5 / zoom;
    radar.lineJoin = "round";
    radar.beginPath();
    for (const point of path) radar.lineTo(...point);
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
  const { currentEdge } = session;
  const { p, yaw, speed, indicator } = frame ?? session;
  const currentRoad = frame ? byRoad.get(frame.way)! : session.currentRoad;
  const time = frame?.t ?? session.time;
  const sideReplay = frame && sideView.getAttribute("aria-pressed") === "true";
  const recorded = frame ?? driverLook(keys, mouse.look);
  const gaze = sideReplay ? undefined : recorded.look;
  const view = sideReplay ? "side" : recorded.view;
  const pressed = frame ? new Set(frame.keys.split(" ")) : keys;
  const blink = time % 0.8 < 0.42;

  const front = move(p, yaw, CAR_LENGTH / 2);
  const signal = nextControl(net, p, front, yaw, frame ? undefined : currentEdge);
  const position = signal && local(front, signal.point, signal.yaw);
  const practiceLine = position && -position.ahead;
  const lane =
    signal && position
      ? Math.max(
          0,
          signal.lanes -
            Math.floor(
              (signal.edge - local(p, signal.point, signal.yaw).right) /
                laneWidth(signal.road),
            ) -
            1,
        )
      : undefined;
  const status =
    signal && !signal.stop && !signal.giveWay
      ? signalStatus(activeCycle, signal, time, lane)
      : undefined;
  const caption = el("mode-caption");
  const bulb = status && ["red", "yellow", "green", "ready"][status.phase];
  if (bulb) caption.dataset.phase = bulb;
  else delete caption.dataset.phase;
  const phase = status && ["红灯", "黄灯", "绿灯", "红黄灯"][status.phase];
  const label = status
    ? "信号灯 · " +
      phase +
      (status.remaining ? " " + status.remaining + " 秒" : "")
    : signal?.stop
      ? "STOP · 停车让行"
      : signal?.giveWay
        ? "减速让行"
        : "前方无信号灯或让行标志";
  if (caption.textContent !== label) caption.textContent = label;
  scene.render(
    frame ?? session.pose(drivingInput(keys)),
    blink ? indicator : 0,
    currentRoad,
    time,
    view,
    frame?.actors ?? sim.actors,
    driverView,
    !!frame,
    gaze,
  );
  const look = el("look");
  const observation = observationCue(
    view,
    examiner.frames,
    replay?.index ?? examiner.frames.length - 1,
    time,
    options.feedback || !!frame,
  );
  if (look.textContent !== observation) look.textContent = observation;
  showLookGuide(
    frame || !options.feedback || finished ? undefined : examiner.lookGuide,
  );
  if (hint && !frame) {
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

  const pace = Math.abs(speed);
  const reach = 90 + pace * 8;
  const way = frame ? undefined : wayfinder?.guide(p, currentEdge, reach);
  const route = way ?? guide(p, frame ? undefined : currentEdge, reach);
  showLimit(frame ? undefined : currentEdge);
  const turn = signal?.turn?.[lane ?? -1];
  const forced =
    turn === "left"
      ? "当前车道只能左转"
      : turn === "right"
        ? "当前车道只能右转"
        : "";
  // The way matters more than the lane, unless the lane leads elsewhere.
  el("direction").textContent =
    forced && way?.turn !== turn
      ? forced + (way?.turn ? "，" + route.direction : "")
      : route.direction;
  showWhereabouts(frame ? undefined : p, yaw, way);
  el("distance").textContent =
    practiceLine !== undefined
      ? "车头距线 " +
        (practiceLine < 5 ? practiceLine.toFixed(1) : Math.ceil(practiceLine)) +
        " m"
      : currentRoad.name;
  el("speed").textContent = String(Math.round(Math.abs(speed) * 3.6));
  const overLimit = frame
    ? frame.overLimit
    : options.feedback
      ? examiner.overLimit
      : undefined;
  el("speed").classList.toggle("over-limit", overLimit !== undefined);
  el("meter").style.width = (Math.abs(speed) / topSpeed) * 100 + "%";
  el("gear").textContent = speed < 0 ? "R" : "D";
  for (const [i, id] of ["left", "right"].entries()) {
    const on = indicator === i * 2 - 1;
    el(id).classList.toggle("on", on);
    el(id).classList.toggle("flash", on && blink);
  }
  const sign = photo?.code
    ? (photo.code === "merge-right"
        ? "左侧车道即将结束，留意右侧合流"
        : (photo.stack ?? [photo.code]).map(signLabel).join(" · ")) +
      "。" +
      origins[(photo as PlacedSign).origin] +
      "。"
    : "";
  const errors = visibleErrors(
    examiner.findings,
    time,
    options.feedback,
    !!frame,
  );

  const cue = signal?.stop
    ? "请在停止线前完全停稳。"
    : turn === "left" || turn === "right"
      ? ""
      : "小地图绿线沿主路延伸，可自由转向。";
  const warnings = errors.map((e) => e.message);
  if (overLimit !== undefined) warnings.push(speedWarning(speed, overLimit));
  const notice = warnings.join("\n") || (!frame && busNotice()) || (hint && !frame ? sign + cue : "");
  if (el("notice").textContent !== notice) el("notice").textContent = notice;
  el("notice").classList.toggle("error", !!warnings.length);
  el("focus-sign").hidden = !hint || !!frame || view !== "chase";
  buttons.forEach((b) =>
    b.classList.toggle("down", pressed.has(b.dataset.key!)),
  );
  drawMap(p, yaw, route.path, pace);
}
// What helps to know the place: the next bus stop of the journey, the next
// well-known building, and how far it still is.
const sides = { left: "左前方", right: "右前方" };
const rounded = (m: number) => (m >= 950 ? (m / 1000).toFixed(1) + " km" : Math.max(10, Math.round(m / 10) * 10) + " m");
function showWhereabouts(p: Point | undefined, yaw: number, way: ReturnType<NonNullable<typeof wayfinder>["guide"]>) {
  const lines: string[] = [];
  const landmark = p && landmarkAhead?.(p, yaw);
  if (landmark) lines.push(sides[landmark.side] + " " + rounded(landmark.metres) + "：" + landmark.name);
  if (way?.stop && way.stop.name !== journey?.goal) lines.push("下一站 " + way.stop.name + " · " + rounded(way.stop.metres));
  if (way && journey) lines.push("离 " + journey.goal + " 还有 " + rounded(way.left));
  const text = lines.join("\n");
  if (el("whereabouts").textContent !== text) el("whereabouts").textContent = text;
}
// The limit in force. A dashed ring marks one that is inferred from the kind
// of road, not read from the map.
let shownLimit = "";
function showLimit(edge: DrivingSession["currentEdge"]) {
  if (!edge) return;
  const rule = map.ruleAt(edge);
  const next = (rule?.limit ?? "–") + ":" + (rule?.source ?? "");
  if (next === shownLimit) return;
  shownLimit = next;
  const badge = el("limit");
  badge.textContent = rule?.limit ? String(rule.limit) : "–";
  badge.classList.toggle("guessed", rule?.source !== "osm");
  badge.classList.toggle("free", !rule?.limit);
  badge.title = rule?.limit
    ? "当前限速 " + rule.limit + (rule.source === "osm" ? "（地图数据）" : "（按道路类型推理）")
    : "没有数字限速";
}
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.12, Math.max(0, (now - last) / 1000));
  last = now;
  if (replay) playback(dt);
  if (!paused)
    advanceClock(dt, (step) => {
      session.advance(step, drivingInput(keys));
      sim.step(step, session);
      examiner.step(keys, sim, instruction());
      if (session.finished) {
        display();
        finish();
      }
      return !paused;
    });
  if (!paused) display();
  requestAnimationFrame(frame);
}
reset();
requestAnimationFrame(frame);
