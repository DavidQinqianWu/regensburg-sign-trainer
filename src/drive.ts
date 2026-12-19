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
} from "./roads.ts";
import { lightPhase } from "./judge.ts";
import { DrivingSession } from "./drivingSession.ts";
import { buildLessons, labels } from "./lessons.ts";
import { SIGN_TYPES } from "./signs.ts";
import { loadSnapshot } from "./snapshot.ts";

const el = (id: string) => document.getElementById(id)!;
const { city: data, traffic } = await loadSnapshot();
const net = roadNetwork(data);
const { junctions, preview } = approachMap(data, traffic);
const scene = await createScene(el("world") as HTMLCanvasElement, net, traffic);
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
const free = el("free") as HTMLInputElement;
free.onchange = () => {
  reset(index);
  free.blur();
};
let photo: (typeof scene.signs)[number] | undefined;
function showPhoto(q: typeof photo) {
  photo = q;
  link.hidden = q?.direction !== "camera";
  if (q) link.href = "?quiz&id=" + q.id;
  el("focus-sign").replaceChildren();
  const code =
    q?.code ??
    (!free.checked && session.lesson.control.stop ? "206" : undefined);
  if (code && scene.faces.has(code))
    el("focus-sign").append(scene.faces.get(code)!);
}
let index = 0;
let session: DrivingSession;
let previewEdge: DrivingSession["currentEdge"];
let nextJunction: ReturnType<typeof preview>;
let paused = false,
  hint = false;
const radar = (el("radar") as HTMLCanvasElement).getContext("2d")!;
const link = el("original") as HTMLAnchorElement;
function reset(i: number) {
  index = i % lessons.length;
  const lesson = lessons[index]!;
  previewEdge = nextJunction = undefined;
  session = new DrivingSession(net, lesson, free.checked, junctions);
  const { control: c, target } = lesson;
  el("progress").hidden = free.checked;
  paused = hint = false;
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
            Math.cos(((q.heading ?? 0) * Math.PI) / 180 - c.yaw) > 0.8,
        ),
  );
}
function overlay() {
  const { finished: done, errors, currentRoad } = session;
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
  if (session.finished) return;
  if (!paused) return overlay();
  paused = false;
  el("overlay").hidden = true;
  el("pause").textContent = "Ⅱ";
}
function signal(direction: number) {
  if (!paused) session.signal(direction);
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
el("continue").onclick = () => (session.finished ? reset(index + 1) : pause());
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
  if (!paused && session.speed !== 0) pause();
};
function drawMap() {
  const { p, yaw, lesson } = session;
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
    radar.lineWidth = roadWidth(s.road);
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
  const {
    lesson,
    p,
    yaw,
    time,
    speed,
    indicator,
    currentRoad,
    crossed,
    errors,
    remaining: remain,
  } = session;
  const { control: c } = lesson;
  const blink = time % 0.8 < 0.42 || time === 0;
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
  if (free.checked) {
    const edge = session.currentEdge;
    if (edge !== previewEdge) {
      previewEdge = edge;
      nextJunction = edge && preview(edge);
    }
    const metres = nextJunction?.remaining(p) ?? Infinity;
    el("instruction").textContent = currentRoad.roundabout
      ? "自由驾驶 · 环岛"
      : nextJunction && metres < 150
        ? "前方约 " +
          Math.round(metres) +
          " m · " +
          shapes[nextJunction.junction.kind]
        : "自由驾驶 · 仅提示转向灯";
  }
  el("distance").textContent = free.checked
    ? currentRoad.name ||
      (currentRoad.kind === "motorway_link" ? "高速匝道" : "连接道路")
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
    session.advance(step, {
      up: keys.has("ArrowUp"),
      down: keys.has("ArrowDown"),
      brake: keys.has("Space"),
      steering: Number(keys.has("ArrowRight")) - Number(keys.has("ArrowLeft")),
    });
    if (session.finished) overlay();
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
  const reverse = params.get("reverse") === "1";
  if (!junctions.edge(spawn.road.id, spawn.i, reverse) || spawn.road.tunnel) {
    free.checked = false;
    reset(0);
    el("instruction").textContent = "所选起点未开放 · 请重新选路";
    return;
  }
  session.spawn(spawn, Number(params.get("at")) || 0, reverse);
  el("instruction").textContent = "自由驾驶 · 路网选点";
  el("round").textContent = "";
  select.selectedIndex = -1;
  select.hidden = true;
}
startOnMap();
requestAnimationFrame(frame);
