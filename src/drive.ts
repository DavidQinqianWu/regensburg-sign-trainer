import { createScene } from "./scene.ts";
import {
  bearing,
  clamp,
  distance,
  local,
  mapPoint,
  move,
  roadNetwork,
  width,
  type MapData,
  type Point,
} from "./roads.ts";
import { lightPhase, TurnJudge } from "./judge.ts";
import { AREA } from "./config.ts";
import { SIGN_TYPES } from "./signs.ts";
import type { Traffic } from "./traffic.ts";

const el = (id: string) => document.getElementById(id)!;
const [data, traffic]: [MapData, Traffic] = (await Promise.all(
  ["city.json", "traffic.json"].map(async (url) => (await fetch(url)).json()),
)) as [MapData, Traffic];
const net = roadNetwork(data);
const scene = await createScene(el("world") as HTMLCanvasElement, net, traffic);
const lessons = [
  { id: 253066923, exit: 83250007, lane: 1, target: 0, run: 43 },
  { id: 402789644, exit: 705296338, lane: 3, target: 1, run: 37 },
  { id: 211531924, exit: -995622674, lane: 3, target: 1, run: 34 },
  { id: 1194469971, exit: 148688857, lane: 0, target: 1, run: 33 },
  { id: 995622674, exit: 211531925, lane: 0, target: -1, run: 33 },
  { id: 401007157, exit: -995622676, lane: 1, target: 1, run: 36 },
  { id: 5098134, exit: 894539605, lane: 0, target: -1, run: 27 },
  { id: 253066923, exit: 240615971, lane: 2, target: 1, run: 44 },
].map((l) => {
  // A negative ID means the exit follows the OSM way in reverse.
  const exit = net.roads.find((r) => r.id === Math.abs(l.exit))!;
  const points = l.exit < 0 ? [...exit.points].reverse() : exit.points;
  const lanes = l.exit < 0 ? exit.lanes - exit.forward : exit.forward;
  let left = 14;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      len = distance(a, b);
    if (left <= len) {
      const yaw = bearing(a, b);
      const gate = move(a, yaw, left, (width * (exit.lanes - lanes)) / 2);
      return {
        ...l,
        control: net.controls.find((c) => c.road.id === l.id)!,
        gate,
        yaw,
        half: (lanes * width) / 2,
        name: exit.name,
      };
    }
    left -= len;
  }
  throw Error("Exit way too short: " + l.exit);
});
let currentRoad = lessons[0]!.control.road;
const select = el("source") as HTMLSelectElement;
const labels = ["左转", "直行", "右转"];
lessons.forEach(({ control, target }, i) =>
  select.add(
    new Option(
      i + 1 + ". " + control.road.name + " · " + labels[target + 1],
      String(i),
    ),
  ),
);
const keys = new Set<string>();
const free = el("free") as HTMLInputElement;
free.onchange = () => {
  reset(index);
  free.blur();
};
let entryYaw: number | undefined,
  turnTime = 0;
let photo: (typeof scene.signs)[number] | undefined;
function showPhoto(q: typeof photo) {
  photo = q;
  link.hidden = q?.direction !== "camera";
  if (q) link.href = "?quiz&id=" + q.id;
  el("focus-sign").replaceChildren();
  const code =
    q?.code ?? (!free.checked && lesson.control.stop ? "206" : undefined);
  if (code && scene.faces.has(code))
    el("focus-sign").append(scene.faces.get(code)!);
}
let index = 0,
  lesson = lessons[0]!,
  p: Point = [0, 0],
  yaw = 0,
  speed = 0,
  indicator = 0,
  time = 0;
let paused = false,
  finished = false,
  hint = false,
  stopped = false,
  crossed = false,
  reverseLock = false;
let judge = new TurnJudge(),
  errors: string[] = [],
  lane = -1,
  steer = 0;
const radar = (el("radar") as HTMLCanvasElement).getContext("2d")!;
const link = el("original") as HTMLAnchorElement;
function reset(i: number) {
  index = i % lessons.length;
  lesson = lessons[index]!;
  const { control: c, run, target } = lesson;
  el("progress").hidden = free.checked;
  currentRoad = c.road;
  yaw = c.yaw;
  p = move(c.point, yaw, -run, c.edge - width * (c.lanes - lesson.lane - 0.5));
  speed = indicator = time = steer = turnTime = 0;
  entryYaw = undefined;
  paused = finished = hint = stopped = crossed = reverseLock = false;
  errors = [];
  judge = new TurnJudge();
  lane = -1;
  keys.clear();
  select.hidden = false;
  select.value = String(index);
  el("round").textContent = index + 1 + " / " + lessons.length;
  el("instruction").textContent = free.checked
    ? "自由驾驶 · 仅提示转向灯"
    : labels[target + 1] + " → " + lesson.name;
  el("overlay").hidden = true;
  el("pause").textContent = "Ⅱ";
  showPhoto(
    lesson.lane === 2 && lesson.id === 253066923
      ? undefined
      : traffic.signs.find(
          (q) =>
            q.direction === "camera" &&
            distance(mapPoint(q), c.point) < 12 &&
            Math.cos(((q.heading ?? 0) * Math.PI) / 180 - yaw) > 0.8,
        ),
  );
}
function report(error: string) {
  if (!errors.includes(error)) errors.push(error);
}
function overlay(done: boolean) {
  finished = done;
  paused = true;
  keys.clear();
  el("overlay").hidden = false;
  el("headline").parentElement!.classList.toggle(
    "error",
    done && errors.length > 0,
  );
  el("summary").textContent = currentRoad.name || "连接道路";
  el("headline").textContent = !done
    ? "已暂停"
    : errors.length
      ? "需要再练一次"
      : "本次检查通过";
  el("reason").textContent = !done
    ? "方向键驾驶，空格刹车。按 Q 或 E 打灯，再按一次关闭。"
    : errors.join("\n") || "已按练习指令通过路口。";
  el("advice").textContent = free.checked
    ? "自由驾驶仅在路口附近提示转向灯。标志与路网覆盖有限，灯色为模拟。"
    : "模型只检查本路口的转向灯、行驶方向及灯色或停车。车道宽度、停止线和灯色为近似模拟，不含其他车辆或行人。";
  el("continue").textContent = done ? "下一路口" : "继续驾驶";
  el("pause").textContent = "▷";
}
function pause() {
  if (finished) return;
  if (!paused) return overlay(false);
  paused = false;
  el("overlay").hidden = true;
  el("pause").textContent = "Ⅱ";
}
function signal(direction: number) {
  if (!paused) indicator = indicator === direction ? 0 : direction;
}
el("left").onclick = () => signal(-1);
el("right").onclick = () => signal(1);
function restart() {
  if (spawn && free.checked && select.selectedIndex === -1) startOnMap();
  else reset(index);
}
el("restart").onclick = el("retry").onclick = restart;
el("skip").onclick = () => reset(index + 1);
el("pause").onclick = pause;
el("continue").onclick = () => (finished ? reset(index + 1) : pause());
el("hint").onclick = () => {
  hint = !hint;
};
select.onchange = () => {
  reset(+select.value);
  select.blur();
};
const buttons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-key]"),
);
for (const button of buttons) {
  button.onpointerdown = (e) => {
    button.setPointerCapture(e.pointerId);
    keys.add(button.dataset.key!);
  };
  button.onlostpointercapture = () => keys.delete(button.dataset.key!);
  button.oncontextmenu = (e) => e.preventDefault();
}
window.onkeydown = (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.target === select) return;
  if (e.code.startsWith("Arrow") || e.code === "Space") {
    e.preventDefault();
    if (!paused) keys.add(e.code);
  }
  if (e.repeat) return;
  switch (e.code) {
    case "KeyQ":
      signal(-1);
      break;
    case "KeyE":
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
      restart();
      break;
  }
};
window.onkeyup = (e) => keys.delete(e.code);
window.onblur = () => {
  keys.clear();
  if (!paused && speed !== 0) pause();
};
function advance(dt: number) {
  const { control: c, target } = lesson;
  const down = keys.has("ArrowDown"),
    up = keys.has("ArrowUp");
  if (!down) reverseLock = false;
  if (down && speed > 0) reverseLock = true;
  const brake = keys.has("Space") || (down && reverseLock) || (up && speed < 0);
  if (brake || (!down && !up))
    speed =
      Math.sign(speed) * Math.max(0, Math.abs(speed) - dt * (brake ? 8 : 1.55));
  else speed = clamp(speed + dt * (up ? 3.6 : -2.7), -4, 13.8);
  time += dt;
  const turn = Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft"));
  steer += (turn - steer) * Math.min(1, dt * 10);
  yaw += (speed * dt * steer) / Math.max(5.2, Math.abs(speed) * 0.95);
  p = move(p, yaw, speed * dt);
  const pos = local(move(p, yaw, 2.14), c.point, c.yaw);
  const dist = distance(p, c.point);
  const roadAtCar = net.nearest(p, free.checked ? currentRoad : undefined);
  if (roadAtCar.way) currentRoad = roadAtCar.way;
  if (
    roadAtCar.gap > 0.45 ||
    (!free.checked && dist > lesson.run + 16) ||
    p[0] < (AREA.west - 12.13) * 72945 ||
    p[0] > (AREA.east - 12.13) * 72945 ||
    p[1] < (49.028 - AREA.north) * 111195 ||
    p[1] > (49.028 - AREA.south) * 111195
  ) {
    report("驶出练习道路");
    overlay(true);
    return;
  }
  if (free.checked) {
    const near = net.junctions.some(
      (j) => Math.abs(j[0] - p[0]) < 20 && distance(j, p) < 20,
    );
    if (!near || (judge.turn && time - turnTime > 2.5)) {
      if (judge.turn) indicator = 0;
      entryYaw = undefined;
      judge = new TurnJudge();
    } else if (speed > 0 && !judge.turn) {
      entryYaw ??= yaw;
      const problem = judge.update(yaw, entryYaw, indicator);
      if (judge.turn) turnTime = time;
      if (problem) report(problem);
    }
    if (time - turnTime > 3) errors = [];
    return;
  }
  if (!crossed && pos.ahead < -3) stopped = false;
  if (!crossed && pos.ahead >= -3 && pos.ahead <= 0 && speed === 0)
    stopped = true;
  if (!crossed && pos.ahead > 0) {
    crossed = true;
    lane = Math.floor((pos.right - c.edge) / width) + c.lanes;
    if (lane < 0 || lane >= c.lanes) report("从错误的车道进入路口");
    if (c.stop && !stopped) report("STOP 线前没有完全停稳");
    const phase = lightPhase(time);
    if (!c.stop && (phase === 0 || phase === 3)) report("红灯越线");
  }
  if (speed > 0) {
    const problem = judge.update(yaw, c.yaw, indicator);
    if (problem) report(problem);
  }
  const exit = local(p, lesson.gate, lesson.yaw);
  const reached =
    exit.ahead >= 0 &&
    Math.abs(exit.right) <= lesson.half &&
    Math.cos(yaw - lesson.yaw) > 0.75;
  if (crossed && (reached || dist > distance(c.point, lesson.gate) + 4)) {
    if (!reached) report("没有驶入指定出口的正确行驶方向");
    const actual = judge.turn;
    if (actual !== target)
      report("指令要求" + labels[target + 1] + "，本次" + labels[actual + 1]);
    const allowed = c.turn?.[lane]?.split(";");
    if (allowed && !allowed.includes(["left", "through", "right"][actual + 1]!))
      report("行驶方向与车道箭头不符");
    overlay(true);
  }
}
function drawMap() {
  radar.fillStyle = "#23364a";
  radar.fillRect(0, 0, 360, 360);
  radar.save();
  radar.translate(180, 222);
  radar.rotate(-yaw);
  radar.scale(2, 2);
  radar.translate(-p[0], -p[1]);
  radar.lineCap = "round";
  for (const s of net.segments) {
    if (
      Math.abs(s.a[0] - p[0]) > 150 + s.length ||
      Math.abs(s.a[1] - p[1]) > 150 + s.length
    )
      continue;
    radar.strokeStyle = "#708298";
    radar.lineWidth = width * s.road.lanes;
    radar.beginPath();
    radar.moveTo(...s.a);
    radar.lineTo(...s.b);
    radar.stroke();
  }
  if (!free.checked) {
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
function display() {
  const { control: c } = lesson;
  const blink = time % 0.8 < 0.42 || time === 0;
  const remain = Math.max(0, -local(move(p, yaw, 2.14), c.point, c.yaw).ahead);
  if (free.checked) {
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
          Math.cos(((q.heading ?? 0) * Math.PI) / 180 - yaw) > 0.8
        );
      })
      .sort((a, b) => distance(mapPoint(a), p) - distance(mapPoint(b), p))[0];
    if (photo !== q) showPhoto(q);
  }
  el("distance").textContent = free.checked
    ? currentRoad.name || "连接道路"
    : crossed
      ? "路口内"
      : Math.ceil(remain) + " m 至停止线";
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
  const cue = c.stop
    ? "线前完全停稳，让行并确认安全。"
    : "红灯和红黄灯停车，绿灯确认安全后通行。";

  const sign = photo
    ? (SIGN_TYPES.find((s) => s.code === photo?.code)?.zh ?? "路牌信息待核实") +
      "。"
    : "";
  el("notice").textContent =
    errors.join("\n") ||
    (hint
      ? free.checked
        ? sign + "路口转弯前按 Q / E 打灯。"
        : sign +
          cue +
          "小地图绿线为目标出口。" +
          (lesson.target
            ? "提前打" +
              (lesson.target === 1 ? "右灯 E" : "左灯 Q") +
              "，注意观察。"
            : "")
      : "");
  el("notice").classList.toggle("error", !!errors.length);
  el("focus-sign").hidden = !free.checked && (crossed || remain > 28);
  buttons.forEach((b) => b.classList.toggle("down", keys.has(b.dataset.key!)));
  drawMap();
  scene.render(
    p,
    yaw,
    keys.has("Space") || keys.has("ArrowDown"),
    blink ? indicator : 0,
    lightPhase(time),
    c.yaw,
    lightPhase(time, true),
    currentRoad,
  );
}
let last = performance.now();
function frame(now: number) {
  let dt = Math.min(0.12, (now - last) / 1000);
  last = now;
  while (dt > 0 && !paused) {
    const step = Math.min(1 / 60, dt);
    advance(step);
    dt -= step;
  }
  if (!paused) display();
  requestAnimationFrame(frame);
}
reset(0);
const params = new URLSearchParams(location.search);
const spawn = net.segments.find(
  (s) =>
    s.road.id === Number(params.get("way")) &&
    s.i === Number(params.get("segment")),
);
function startOnMap() {
  if (!spawn) return;
  free.checked = true;
  reset(0);
  const along = clamp(Number(params.get("at")) || 0, 0, spawn.length);
  p = move(spawn.a, spawn.yaw, along, ((spawn.road.lanes - 1) * width) / 2);
  currentRoad = spawn.road;
  yaw = spawn.yaw;
  el("instruction").textContent = "自由驾驶 · 路网选点";
  el("round").textContent = "";
  select.selectedIndex = -1;
  select.hidden = true;
}
startOnMap();
requestAnimationFrame(frame);
