import "./cityPlan.css";
import { places, streetStart } from "#core/practice/cityStreets.ts";
import { practiceMap, passage } from "#core/practice/practiceMap.ts";
import { cityPaths } from "#core/practice/cityPaths.ts";
import { practiceSurface } from "#core/practice/practiceSurface.ts";
import { practiceMarkings } from "#core/practice/practiceMarkings.ts";
import { lanesFor } from "#core/algorithms/roads/lanes.ts";
import {
  clamp,
  distance,
  mapPoint,
  move,
} from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import { signFace } from "../../rendering/roadSigns.ts";
import { signLabel } from "#core/data/signs.ts";
import type { Marker } from "#core/data/traffic.ts";

const el = (id: string) => document.getElementById(id)!;
const canvas = el("city-canvas") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const { city, traffic } = practiceMap();
const net = roadNetwork(city);
const surface = practiceSurface(net);
const paths = cityPaths(net);
const markers = traffic.signs.map((sign) => ({ sign, p: mapPoint(sign) }));
const codes = (s: Marker) => s.stack ?? [s.code!];
const faces = new Map<string, HTMLCanvasElement>();
await Promise.all(
  [...new Set(traffic.signs.flatMap(codes))].map(async (code) => {
    faces.set(code, await signFace(code, true));
  }),
);

// Reuse the actual surface triangles, including flared junction mouths.
// Give every subpath the same winding so overlaps never punch through.
function triangles(mesh: number[]) {
  const path = new Path2D();
  for (let i = 0; i < mesh.length; i += 9) {
    const x = mesh[i]!,
      z = mesh[i + 2]!,
      a = mesh[i + 3]!,
      b = mesh[i + 5]!,
      c = mesh[i + 6]!,
      d = mesh[i + 8]!;
    path.moveTo(x, z);
    if ((a - x) * (d - z) > (b - z) * (c - x)) {
      path.lineTo(a, b);
      path.lineTo(c, d);
    } else {
      path.lineTo(c, d);
      path.lineTo(a, b);
    }
    path.closePath();
  }
  return path;
}
const layers: [Path2D, string][] = [
  [triangles(surface.pavements), "#d0cec3"],
  [triangles(surface.curbs), "#fffdf3"],
  [triangles(surface.asphalt), "#4c5c6e"],
  [triangles(surface.shared), "#ae9581"],
  [triangles(surface.island), "#85b478"],
  [triangles(surface.lines), "#fffcf3"],
  [triangles(practiceMarkings(net, traffic)), "#fff"],
  [triangles(paths.walkway), "#d0cec3"],
  [triangles(paths.cycle), "#c64c47"],
  [triangles(paths.dashes), "#fff"],
];
const points = city.roads.flatMap((r) => r.points);
function extent(axis: 0 | 1) {
  const values = points.map((p) => p[axis]);
  const min = Math.min(...values),
    max = Math.max(...values);
  return { size: max - min + 48, middle: (min + max) / 2 };
}
const x = extent(0),
  z = extent(1);
const centre: Point = [x.middle, z.middle];
let focus = centre,
  scale = 1,
  initial = 1;
const entry = el("city-link") as HTMLAnchorElement;
const locationParams = new URLSearchParams(location.search);
let width = 0,
  height = 0,
  selected = places.findIndex((p) => p.id === locationParams.get("street")),
  showSigns = true,
  showFlow = true;
const xy = (p: Point): Point => [
  (p[0] - focus[0]) * scale + width / 2,
  (p[1] - focus[1]) * scale + height / 2,
];
const world = (px: number, py: number): Point => [
  focus[0] + (px - width / 2) / scale,
  focus[1] + (py - height / 2) / scale,
];

const roadLength = net.segments.reduce((sum, s) => sum + s.length, 0);
const onRing = new Set(
  city.roads.filter((r) => r.roundabout).flatMap((r) => r.points.map(String)),
);
const junctions =
  net.junctions.filter((p) => !onRing.has(String(p))).length +
  city.roads.filter((r) => r.roundabout).length;
el("city-counts").textContent =
  (roadLength / 1000).toFixed(2) +
  " km · " +
  junctions +
  " 个路口 · " +
  traffic.signs.flatMap(codes).length +
  " 块路牌";

function face(code: string) {
  const copy = document.createElement("canvas");
  copy.width = copy.height = 96;
  copy.getContext("2d")!.drawImage(faces.get(code)!, 0, 0, 96, 96);
  return copy;
}
function choose(index: number) {
  selected = index;
  const place = places[index];
  const target = new URL(entry.href);
  if (place) target.searchParams.set("street", place.id);
  else target.searchParams.delete("street");
  entry.href = target.href;
  entry.textContent = place ? "从" + place.label + "进入 3D" : "进入 3D 路面";
  focus = place?.at ?? centre;
  scale = place
    ? Math.min(20, Math.min(width, height - 42) / place.size)
    : initial;
  el("sign-detail").hidden = true;
  const title = document.createElement("strong");
  title.textContent = place?.label ?? "查看道路细节";
  el("street-detail").replaceChildren(
    title,
    place?.description ??
      "选择路段或点击地图放大。拖动平移，点击路牌查看含义和来向。",
  );
  if (place) {
    const tip = document.createElement("small");
    tip.textContent = "蓝色箭头是 3D 起点";
    el("street-detail").append(tip);
  }
  Array.from(el("districts").children).forEach((btn, i) =>
    btn.setAttribute("aria-pressed", String(index === i)),
  );
  draw();
}
for (const [i, place] of places.entries()) {
  const button = document.createElement("button");
  button.append(face(place.icon), place.label);
  button.onclick = () => choose(i);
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
  ctx.strokeStyle = "#e4eedf";
  ctx.fillStyle = "#3d5862";
  ctx.strokeText(value, 0, 0);
  ctx.fillText(value, 0, 0);
  ctx.restore();
}

function flow(p: Point, yaw: number) {
  const size = clamp(scale * 0.7, 1.8, 6);
  ctx.save();
  ctx.translate(...xy(p));
  ctx.rotate(yaw);
  ctx.fillStyle = "#71f6d5";
  ctx.beginPath();
  ctx.moveTo(0, -size * 1.65);
  ctx.lineTo(size, size);
  ctx.lineTo(0, size * 0.45);
  ctx.lineTo(-size, size);
  ctx.fill();
  ctx.restore();
}
const arrows: { p: Point; yaw: number }[] = [];
for (const s of net.segments) {
  if (s.road.roundabout) {
    if (s.i % 6 === 3)
      arrows.push({ p: move(s.a, s.yaw, s.length / 2), yaw: s.yaw });
    continue;
  }
  if (s.length < 31 || s.road.lanes === 1) continue;
  for (const reverse of [false, true]) {
    const yaw = s.yaw + (reverse ? Math.PI : 0);
    for (const lane of lanesFor(s.road, reverse)) {
      const p = move(reverse ? s.b : s.a, yaw, s.length * 0.45, lane.offset);
      if (
        net.controls.some((c) => distance(c.point, p) < 14) ||
        (s.road.id === 2 && !reverse)
      )
        continue;
      arrows.push({ p, yaw });
    }
  }
}

const hits: { at: Point; sign: Marker; radius: number }[] = [];
function signs() {
  const size = clamp(7 * scale, 16, 34);
  const used: Point[] = [];
  // Prefer stop controls to repeated priority diamonds at overview scale.
  for (const { sign, p } of markers) {
    const [a, b] = xy(p);
    if (a < -size || b < -size || a > width + size || b > height + size)
      continue;
    const stack = codes(sign);
    const yaw = (sign.heading! * Math.PI) / 180;
    const offset =
      sign.code === "222" || sign.code === "239"
        ? 0
        : (sign.code === "237" ? Math.cos(yaw) : Math.sign(sign.offset!)) *
          size *
          0.75;
    const at = move([a, b], yaw, sign.code === "239" ? size * 1.25 : 0, offset);
    let crowded = used.some((q) => distance(q, at) < size * 1.08);
    if (crowded && scale >= 3 && offset && !sign.stack) {
      const alternative = move(at, yaw, 0, Math.sign(offset) * size * 1.1);
      if (!used.some((q) => distance(q, alternative) < size * 1.04)) {
        at[0] = alternative[0];
        at[1] = alternative[1];
        crowded = false;
      }
    }
    const small =
      (crowded && scale < 6) ||
      (scale < 3 &&
        (stack[0] === "306" ||
          (stack[0] === "205" && !sign.stack && Math.hypot(...p) < 20)));
    ctx.beginPath();
    ctx.arc(a, b, small ? 2.3 : 2, 0, 2 * Math.PI);
    ctx.fillStyle = small ? "#6589a0" : "#244765";
    ctx.fill();
    hits.push({ at: [a, b], radius: 6, sign });
    if (small) continue;
    used.push(at);
    ctx.strokeStyle = "#47637a99";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(a, b);
    ctx.lineTo(...at);
    ctx.stroke();
    for (const [i, code] of stack.entries()) {
      const pos = move(at, yaw, 0, Math.sign(offset) * i * size);
      ctx.save();
      ctx.translate(...pos);
      if (code === "220" || code === "220-10") ctx.rotate(yaw);
      ctx.drawImage(faces.get(code)!, -size / 2, -size / 2, size, size);
      ctx.restore();
      hits.push({ at: pos, sign, radius: size * 0.56 });
    }
  }
}
function draw() {
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  ctx.translate(-focus[0], -focus[1]);
  // The school path and pitch are on the inside of the western crossing.
  const west = net.crossings.find((c) => c.road.id === 7)!.point;
  ctx.fillStyle = "#d0cec3";
  ctx.fillRect(west[0] + 5, -1.2, 15, 2.4);
  ctx.fillStyle = "#d6b49b";
  ctx.fillRect(west[0] + 20, -12, 14, 24);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 0.25;
  ctx.strokeRect(west[0] + 21, -11, 12, 22);
  for (const [path, color] of layers) {
    ctx.fillStyle = color;
    ctx.fill(path);
  }
  const divider = mapPoint(traffic.signs.find((s) => s.code === "222")!);
  ctx.fillStyle = "#e8e2d6";
  ctx.fillRect(divider[0] - 0.38, divider[1] - 6.33, 0.76, 7.05);
  // Show both portals without suggesting a motor connection across the deck.
  const [bx, bz] = passage.center;
  for (const side of [-1, 1]) {
    ctx.fillStyle = "#b8aa96";
    ctx.fillRect(
      bx + (side < 0 ? -15 : 5.9),
      bz - passage.length / 2,
      9.1,
      passage.length,
    );
    ctx.fillStyle = "#605c59";
    ctx.fillRect(bx - 15, bz + (side * passage.length) / 2 - 0.45, 30, 0.9);
  }
  ctx.restore();
  if (showFlow) for (const a of arrows) flow(a.p, a.yaw);
  if (scale > 1) {
    const labels: [number, number, number, number?][] = [
      [1, 16, 69, -90],
      [2, 16, -56, -90],
      [3, 52, 15],
      [4, 64, 101],
      [5, 73, 33],
      [7, -286, 88],
      [8, -250, -23, -90],
      [9, 0, -165],
      [10, -170, -14],
      [11, -59, 45],
      [12, -93, 86, -90],
    ];
    for (const [id, x, z, angle = 0] of labels) {
      if (id === 12 && scale < 3) continue;
      text(
        city.roads[id - 1]!.name,
        xy([x, z]),
        clamp(8 * scale, 11, 15),
        (angle * Math.PI) / 180,
      );
    }
  }
  hits.length = 0;
  if (showSigns) signs();
  // One symbol per signal approach when zoomed, a single intersection
  // symbol otherwise. All three lenses are a legend, not a phase reading.
  const lights = traffic.observations
    .filter((o) => o.category === "signal_head")
    .map(mapPoint);
  for (const p of scale < 3 ? [[0, 0] as Point] : lights) {
    const [a, b] = xy(p);
    ctx.fillStyle = "#1a3246";
    ctx.beginPath();
    ctx.roundRect(a - 5, b - 12, 10, 24, 3);
    ctx.fill();
    for (const [i, color] of ["#ff736b", "#ffd55e", "#40e5ab"].entries()) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(a, b + (i - 1) * 7, 2.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const place = places[selected];
  if (place) {
    const start = streetStart(net, place.id)!;
    const s = net.segments.find(
      (s) => s.road.id === start.way && s.i === start.segment,
    )!;
    const yaw = s.yaw + (start.reverse ? Math.PI : 0);
    ctx.save();
    ctx.translate(
      ...xy(
        move(
          place.from,
          yaw,
          0,
          lanesFor(s.road, start.reverse).at(-1)!.offset,
        ),
      ),
    );
    ctx.rotate(yaw);
    ctx.fillStyle = "#1860de";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(9, 9);
    ctx.lineTo(0, 6);
    ctx.lineTo(-9, 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  const metres =
    [100, 50, 20, 10, 5, 2, 1].find(
      (m) => m * scale < width * 0.2 && m * scale < 120,
    ) ?? 1;
  ctx.strokeStyle = "#516979";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(22, height - 26);
  ctx.lineTo(22, height - 20);
  ctx.lineTo(22 + metres * scale, height - 20);
  ctx.lineTo(22 + metres * scale, height - 26);
  ctx.stroke();
  text(metres + " m", [22 + (metres * scale) / 2, height - 36], 11);
  text("N", [width - 29, 23], 12);
  ctx.fillStyle = "#37566a";
  ctx.beginPath();
  ctx.moveTo(width - 29, 33);
  ctx.lineTo(width - 22, 53);
  ctx.lineTo(width - 29, 48);
  ctx.lineTo(width - 36, 53);
  ctx.fill();
}

const detail = el("sign-detail");
function pan(p: Point) {
  focus = [
    clamp(p[0], x.middle - x.size / 2, x.middle + x.size / 2),
    clamp(p[1], z.middle - z.size / 2, z.middle + z.size / 2),
  ];
  detail.hidden = true;
  draw();
}
function zoom(factor: number, a = width / 2, b = height / 2) {
  const before = world(a, b);
  scale = clamp(scale * factor, initial, 32);
  const after = world(a, b);
  pan([focus[0] + before[0] - after[0], focus[1] + before[1] - after[1]]);
}
function inspect(p: Point) {
  const match = hits
    .filter((h) => distance(h.at, p) <= h.radius)
    .sort((a, b) => distance(a.at, p) - distance(b.at, p))[0];
  if (!match) {
    if (!detail.hidden) {
      detail.hidden = true;
      return;
    }
    const at = world(...p);
    if (scale < 32) {
      scale = Math.min(32, scale * 2);
      pan(at);
    }
    return;
  }
  const { sign } = match;
  const [a, b] = mapPoint(sign);
  scale = Math.max(scale, 6);
  pan([a, b]);
  const name =
    city.roads.find((r) => r.id === sign.candidateWay)?.name ??
    (sign.code === "237" ? "环城路自行车道" : "学园步道");
  const label = document.createElement("div"),
    title = document.createElement("strong"),
    sub = document.createElement("span");
  title.textContent = codes(sign).map(signLabel).join(" · ");
  const dir = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"][
    Math.round(sign.heading! / 45) % 8
  ];
  sub.textContent =
    name +
    " · 面向往" +
    dir +
    "方向" +
    (sign.code === "239"
      ? "的行人"
      : sign.code === "237"
        ? "的骑行者"
        : "的来车");
  label.append(title, sub);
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
      choose(-1);
      break;
    default:
      return;
  }
  e.preventDefault();
};
el("zoom-in").onclick = () => zoom(1.5);
el("zoom-out").onclick = () => zoom(1 / 1.5);
el("fit-city").onclick = () => choose(-1);
for (const id of ["show-signs", "show-flow"]) {
  const button = el(id);
  button.onclick = () => {
    const active = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(active));
    if (id === "show-signs") showSigns = active;
    else showFlow = active;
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
