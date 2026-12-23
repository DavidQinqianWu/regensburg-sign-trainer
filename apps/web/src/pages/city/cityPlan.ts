import "./cityPlan.css";
import { loadRegensburg } from "#core/regensburg/city.ts";
import { customPlace, placeLabel, places, placeStart } from "#core/regensburg/places.ts";
import type { PlacedSign } from "#core/regensburg/signPlan.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import { clamp, distance, local, mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import type { Point, Road } from "#core/data/roads.ts";
import { signFace } from "../../rendering/roadSigns.ts";
import { signLabel } from "#core/data/signs.ts";
import { waterLevel } from "#core/regensburg/terrain.ts";

const el = (id: string) => document.getElementById(id)!;
const canvas = el("city-canvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
el("city-counts").textContent = "正在加载路网…";
const { city, traffic, net, terrain, model } = await loadRegensburg();
const placed = traffic.signs as PlacedSign[];
const markers = placed.map((sign) => ({ sign, p: mapPoint(sign) }));
const codes = (s: PlacedSign) => s.stack ?? [s.code!];
const faces = new Map<string, HTMLCanvasElement>();
await Promise.all(
  [...new Set(placed.flatMap(codes))].map(async (code) => {
    faces.set(code, await signFace(code, true));
  }),
);

// One path per class of road. Drawing the whole network stays quick then.
const classes = [
  { kinds: ["service", "track"], color: "#fbfaf5", edge: "#c9ccc3", least: 0.8, from: 0.12 },
  { kinds: ["residential", "living_street", "unclassified", "pedestrian"], color: "#ffffff", edge: "#b9bdb6", least: 1.1, from: 0.06 },
  { kinds: ["tertiary", "tertiary_link"], color: "#fff6c4", edge: "#b8ab6a", least: 1.9, from: 0 },
  { kinds: ["secondary", "secondary_link", "primary", "primary_link"], color: "#ffd98a", edge: "#bb8d3f", least: 2.4, from: 0 },
  { kinds: ["trunk", "trunk_link", "motorway", "motorway_link"], color: "#8fb0ea", edge: "#4c70b5", least: 2.8, from: 0 },
];
type Batch = { path: Path2D; width: number };
const layers = classes.map((c) => {
  const batches = new Map<number, Batch>();
  for (const road of city.roads) {
    if (!c.kinds.includes(road.kind ?? "residential")) continue;
    const width = Math.round(roadWidth(road));
    if (!batches.has(width)) batches.set(width, { path: new Path2D(), width });
    const { path } = batches.get(width)!;
    road.points.forEach((p, i) => (i ? path.lineTo(...p) : path.moveTo(...p)));
  }
  return { ...c, batches: [...batches.values()] };
});
const river = new Path2D();
{
  const { spacing, origin, columns, rows } = terrain;
  for (let j = 0; j < rows - 1; j++)
    for (let i = 0; i < columns - 1; i++) {
      const at = (n: number): Point => [(n - origin[0]) * spacing, (j - origin[1]) * spacing];
      if (waterLevel(terrain, at(i)) === undefined) continue;
      const first = i;
      while (i < columns - 1 && waterLevel(terrain, at(i)) !== undefined) i++;
      river.rect(...at(first - 0.5), (i - first) * spacing, spacing * 1.05);
    }
}

const points = city.roads.flatMap((r) => r.points);
function extent(axis: 0 | 1) {
  let min = Infinity,
    max = -Infinity;
  for (const p of points) {
    min = Math.min(min, p[axis]);
    max = Math.max(max, p[axis]);
  }
  return { size: max - min + 48, middle: (min + max) / 2 };
}
const x = extent(0),
  z = extent(1);
const centre: Point = [x.middle, z.middle];
let focus = centre,
  scale = 1,
  initial = 1;
const entry = el("city-link") as HTMLAnchorElement;
let width = 0,
  height = 0,
  selected = new URLSearchParams(location.search).get("street") ?? "",
  showSigns = true,
  showInferred = true;
const xy = (p: Point): Point => [
  (p[0] - focus[0]) * scale + width / 2,
  (p[1] - focus[1]) * scale + height / 2,
];
const world = (px: number, py: number): Point => [
  focus[0] + (px - width / 2) / scale,
  focus[1] + (py - height / 2) / scale,
];

const total = net.segments.reduce((sum, s) => sum + s.length, 0);
const from = (origin: string) => placed.filter((s) => s.origin === origin).length;
el("city-counts").textContent =
  Math.round(total / 1000) + " km 道路 · 照片识别 " + from("photo") + " 处标志 · 地图标注 " + from("osm") + " 处 · AI 推理 " + from("inferred") + " 处";

function face(code: string) {
  const copy = document.createElement("canvas");
  copy.width = copy.height = 96;
  copy.getContext("2d")!.drawImage(faces.get(code)!, 0, 0, 96, 96);
  return copy;
}
function pose(id: string) {
  const start = placeStart(net, id);
  const s = start && net.segments.find((s) => s.road.id === start.way && s.i === start.segment);
  if (!start || !s) return;
  return { p: move(s.a, s.yaw, start.at), yaw: s.yaw + (start.reverse ? Math.PI : 0) };
}
function choose(id: string, move = true) {
  const at = pose(id);
  selected = at ? id : "";
  const target = new URL(entry.href);
  if (at) target.searchParams.set("street", id);
  else target.searchParams.delete("street");
  entry.href = target.href;
  const name = at && placeLabel(net, id);
  entry.textContent = at ? "从这里进入 3D" : "进入 3D 路面";
  if (move) {
    focus = at?.p ?? centre;
    scale = at ? 1.1 : initial;
  }
  el("sign-detail").hidden = true;
  const title = document.createElement("strong");
  title.textContent = name || "选一个起点";
  el("street-detail").replaceChildren(
    title,
    places.find((p) => p.id === id)?.description ??
      (at
        ? "从点击的位置沿箭头方向出发。再点一次同一条路可以调头。"
        : "从上面选一个练习地点，或者放大后直接点击任意一条路。拖动平移，点击路牌查看含义和来源。"),
  );
  if (at) {
    const tip = document.createElement("small");
    tip.textContent = "蓝色箭头是 3D 起点";
    el("street-detail").append(tip);
  }
  Array.from(el("districts").children).forEach((btn) =>
    btn.setAttribute("aria-pressed", String((btn as HTMLElement).dataset.place === id)),
  );
  draw();
}
for (const place of places) {
  const button = document.createElement("button");
  button.dataset.place = place.id;
  button.append(place.label);
  button.onclick = () => choose(place.id);
  el("districts").append(button);
}
function text(value: string, p: Point, size: number, angle = 0) {
  ctx.save();
  ctx.translate(...p);
  ctx.rotate(angle);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 " + size + "px system-ui, sans-serif";
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#fffffff0";
  ctx.fillStyle = "#2f4a56";
  ctx.strokeText(value, 0, 0);
  ctx.fillText(value, 0, 0);
  ctx.restore();
}
const visible = ([a, b]: Point, margin: number) =>
  a > -margin && b > -margin && a < width + margin && b < height + margin;

const hits: { at: Point; sign: PlacedSign; radius: number }[] = [];
function signs() {
  const size = clamp(5 * scale, 13, 34);
  for (const { sign, p } of markers) {
    if (sign.origin === "inferred" && !showInferred) continue;
    const [a, b] = xy(p);
    if (!visible([a, b], size)) continue;
    const yaw = ((sign.heading ?? 0) * Math.PI) / 180;
    if (scale < 1.6) {
      ctx.fillStyle = sign.origin === "inferred" ? "#f28a12" : "#1c5bb8";
      ctx.beginPath();
      ctx.arc(a, b, 2, 0, Math.PI * 2);
      ctx.fill();
      hits.push({ at: [a, b], radius: 6, sign });
      continue;
    }
    for (const [i, code] of codes(sign).entries()) {
      const at = move([a, b], yaw, 0, size * (0.6 + i));
      if (sign.origin === "inferred") {
        ctx.fillStyle = "#ff9d1c";
        ctx.beginPath();
        ctx.arc(at[0], at[1], size * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.drawImage(faces.get(code)!, at[0] - size / 2, at[1] - size / 2, size, size);
      hits.push({ at, sign, radius: size * 0.56 });
    }
  }
}
function names() {
  const used: Point[] = [];
  const ranked = [...named].sort((a, b) => b.length - a.length);
  for (const { name, p, yaw, length } of ranked) {
    if (length * scale < name.length * 6.5) break;
    const at = xy(p);
    if (!visible(at, 40) || used.some((q) => distance(q, at) < 90)) continue;
    used.push(at);
    const angle = yaw - Math.PI / 2;
    text(name, at, 12, Math.cos(angle) < 0 ? angle + Math.PI : angle);
  }
}
const named = city.roads.flatMap((road) => {
  if (!road.name) return [];
  const i = Math.floor((road.points.length - 1) / 2);
  const [a, b] = [road.points[i]!, road.points[i + 1]!];
  const length = road.points.slice(1).reduce((n, q, k) => n + distance(q, road.points[k]!), 0);
  return [{ name: road.name, p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point, yaw: Math.atan2(b[0] - a[0], a[1] - b[1]), length }];
});
const lights = net.controls.filter((c) => !c.stop && !c.giveWay);
function draw() {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  ctx.translate(-focus[0], -focus[1]);
  ctx.fillStyle = "#a9cfe0";
  ctx.fill(river);
  ctx.lineJoin = ctx.lineCap = "round";
  for (const pass of ["edge", "color"] as const)
    for (const layer of layers) {
      if (scale < layer.from) continue;
      ctx.strokeStyle = layer[pass];
      for (const { path, width } of layer.batches) {
        ctx.lineWidth = Math.max(width, layer.least / scale) + (pass === "edge" ? 1.6 / scale : 0);
        ctx.stroke(path);
      }
    }
  ctx.restore();
  names();
  hits.length = 0;
  if (scale > 0.7)
    for (const c of lights) {
      const [a, b] = xy(move(c.point, c.yaw, 0, c.edge + 1));
      if (!visible([a, b], 12)) continue;
      const u = clamp(scale, 0.6, 2.2) * 2;
      ctx.fillStyle = "#1a3246";
      ctx.beginPath();
      ctx.roundRect(a - u, b - 2.6 * u, 2 * u, 5.2 * u, u * 0.6);
      ctx.fill();
      for (const [i, color] of ["#ff736b", "#ffd55e", "#40e5ab"].entries()) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(a, b + (i - 1) * 1.6 * u, 0.65 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  if (showSigns && scale > 0.5) signs();
  const marks = places.map((p) => ({ id: p.id, at: pose(p.id) }));
  if (scale < 0.7)
    for (const { id, at } of marks) {
      if (!at || id === selected) continue;
      ctx.beginPath();
      ctx.arc(...xy(at.p), 5, 0, Math.PI * 2);
      ctx.fillStyle = "#1860de";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "white";
      ctx.stroke();
    }
  const start = pose(selected);
  if (start) {
    ctx.save();
    ctx.translate(...xy(start.p));
    ctx.rotate(start.yaw);
    ctx.fillStyle = "#1860de";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -15);
    ctx.lineTo(11, 11);
    ctx.lineTo(0, 7);
    ctx.lineTo(-11, 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  const metres =
    [5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5].find(
      (m) => m * scale < width * 0.2 && m * scale < 120,
    ) ?? 5;
  ctx.strokeStyle = "#516979";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(22, height - 26);
  ctx.lineTo(22, height - 20);
  ctx.lineTo(22 + metres * scale, height - 20);
  ctx.lineTo(22 + metres * scale, height - 26);
  ctx.stroke();
  text(metres >= 1000 ? metres / 1000 + " km" : metres + " m", [22 + (metres * scale) / 2, height - 36], 11);
}

const detail = el("sign-detail");
let pending = 0;
function pan(p: Point) {
  focus = [
    clamp(p[0], x.middle - x.size / 2, x.middle + x.size / 2),
    clamp(p[1], z.middle - z.size / 2, z.middle + z.size / 2),
  ];
  detail.hidden = true;
  pending ||= requestAnimationFrame(() => {
    pending = 0;
    draw();
  });
}
function zoom(factor: number, a = width / 2, b = height / 2) {
  const before = world(a, b);
  scale = clamp(scale * factor, initial, 16);
  const after = world(a, b);
  pan([focus[0] + before[0] - after[0], focus[1] + before[1] - after[1]]);
}
const sources: Record<PlacedSign["origin"], string> = {
  photo: "照片识别",
  osm: "地图标注",
  inferred: "AI 推理，现场可能不同",
};
function startFrom(p: Point) {
  let best: { road: Road; i: number; at: number } | undefined,
    gap = 16 / scale + 3;
  for (const s of net.nearby(p)) {
    const { right, ahead } = local(p, s.a, s.yaw);
    const at = clamp(ahead, 0, s.length);
    const d = Math.hypot(right, ahead - at);
    if (d >= gap) continue;
    gap = d;
    best = { road: s.road, i: s.i, at };
  }
  if (!best) return false;
  const { road, i, at } = best;
  const here = (reverse: boolean) => customPlace(road.id, i, at, reverse);
  const allowed = [false, true].filter((r) => model.graph.allows(road.id, r));
  if (!allowed.length) return false;
  const turned = selected.startsWith("w" + road.id + ".") && !selected.endsWith("r");
  choose(here(allowed.length > 1 ? turned : allowed[0]!), false);
  return true;
}
function inspect(p: Point) {
  const match = hits
    .filter((h) => distance(h.at, p) <= h.radius)
    .sort((a, b) => distance(a.at, p) - distance(b.at, p))[0];
  if (!match) {
    detail.hidden = true;
    if (scale > 0.4 && startFrom(world(...p))) return;
    if (scale < 2) zoom(2, ...p);
    return;
  }
  const { sign } = match;
  const name = city.roads.find((r) => r.id === sign.candidateWay)?.name || "连接道路";
  const label = document.createElement("div"),
    title = document.createElement("strong"),
    sub = document.createElement("span"),
    basis = document.createElement("span");
  title.textContent = codes(sign).map(signLabel).join(" · ");
  sub.textContent = name;
  basis.textContent = sources[sign.origin] + (sign.origin === "inferred" ? "。依据：" + sign.basis : "");
  label.append(title, sub, basis);
  detail.replaceChildren(...codes(sign).map(face), label);
  detail.hidden = false;
}
let drag: { x: number; y: number; at: Point; id: number } | undefined;
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, at: focus, id: e.pointerId };
};
canvas.onpointermove = (e) => {
  if (drag?.id !== e.pointerId) return;
  pan([
    drag.at[0] + (drag.x - e.clientX) / scale,
    drag.at[1] + (drag.y - e.clientY) / scale,
  ]);
};
canvas.onpointerup = (e) => {
  if (drag?.id !== e.pointerId) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5)
    inspect([e.offsetX, e.offsetY]);
  drag = undefined;
};
canvas.onlostpointercapture = () => {
  drag = undefined;
};
canvas.onwheel = (e) => {
  e.preventDefault();
  zoom(Math.exp(clamp(-e.deltaY * 0.004, -0.55, 0.55)), e.offsetX, e.offsetY);
};
canvas.onkeydown = (e) => {
  const d = 42 / scale;
  const [a, b] = focus;
  switch (e.key) {
    case "ArrowUp":
      pan([a, b - d]);
      break;
    case "ArrowDown":
      pan([a, b + d]);
      break;
    case "ArrowLeft":
      pan([a - d, b]);
      break;
    case "ArrowRight":
      pan([a + d, b]);
      break;
    case "+":
    case "=":
      zoom(1.5);
      break;
    case "-":
      zoom(1 / 1.5);
      break;
    case "Escape":
      choose("");
      break;
    default:
      return;
  }
  e.preventDefault();
};
el("zoom-in").onclick = () => zoom(1.5);
el("zoom-out").onclick = () => zoom(1 / 1.5);
el("fit-city").onclick = () => choose("");
for (const id of ["show-signs", "show-inferred"]) {
  const button = el(id);
  button.onclick = () => {
    const active = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(active));
    if (id === "show-signs") showSigns = active;
    else showInferred = active;
    detail.hidden = true;
    draw();
  };
}
new ResizeObserver(() => {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const dpr = Math.min(2, devicePixelRatio);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  initial = Math.min(width / x.size, (height - 60) / z.size);
  choose(selected);
}).observe(canvas);
