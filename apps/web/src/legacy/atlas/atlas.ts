import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { buildControlGroups } from "#core/algorithms/traffic/controlGroups.ts";
import { signCounts, signDetails } from "#core/algorithms/signs/evidence.ts";
import { inferredMarkers } from "#core/algorithms/signs/signInference.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import {
  clamp,
  local,
  mapPoint,
  move,
} from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import { installPicker } from "./roadPicker.ts";
import "leaflet/dist/leaflet.css";
import * as L from "leaflet";
import { AREA } from "#core/config.ts";
import { MAP_ATTRIBUTION } from "../config.ts";
import { laneArrows } from "#core/algorithms/roads/roadPaint.ts";
import { signFace } from "../../rendering/roadSigns.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import { loadSnapshot } from "#core/data/snapshot.ts";
import { SIGN_TYPES } from "#core/data/signs.ts";

document.title = "Regensburg · 本地路网";
const { city, traffic } = await loadSnapshot().catch((error) => {
  document.getElementById("map-status")!.textContent =
    "地图版本加载失败，请刷新或运行 npm run data:export。";
  throw error;
});
const net = roadNetwork(city);
const ll = ([x, z]: Point): L.LatLngTuple => [
  49.028 - z / 111195,
  12.13 + x / 72945,
];
const map = L.map("atlas", {
  preferCanvas: true,
  minZoom: 12,
  maxZoom: 21,
  zoomControl: false,
}).setView([49.02736, 12.13889], 17);
L.control.zoom({ position: "bottomright" }).addTo(map);
map.attributionControl.addAttribution(
  MAP_ATTRIBUTION + " · © Mapillary contributors CC BY-SA",
);
const model = approachMap(city, traffic);
const controls = buildControlGroups(model, traffic);
const proposed = inferredMarkers(model, traffic);
const markers = [...traffic.signs, ...proposed];
const picker = installPicker(map, net, ll, model, (edge) => {
  const groups = controls.forEdge(edge);
  const signs = markers.filter(
    (s) => s.candidateWay === edge.road.id && s.match?.reverse === edge.reverse,
  );
  const verified = groups.filter((g) => g.scorable).length;
  return (
    "本向候选标志 " +
    signs.length +
    " 条 · 灯组 " +
    groups.length +
    (groups.length ? "（可判定 " + verified + "）" : "")
  );
});
const status = document.getElementById("map-status")!;
const observations = document.getElementById(
  "observations",
) as HTMLInputElement;
const observed = document.querySelector<HTMLInputElement>("#observed")!;
const inferred = document.querySelector<HTMLInputElement>("#inferred")!;
for (const box of [observations, observed, inferred])
  box.onchange = () => {
    map.closePopup();
    redraw();
  };
document.getElementById("audit-counts")!.textContent =
  "已收集 " +
  traffic.signs.length +
  " 条标志记录，非全城覆盖率\n" +
  Object.entries(signCounts(traffic.signs))
    .map(([key, n]) => key + " " + n)
    .join(" · ") +
  "\n灯组 " +
  controls.groups.length +
  " · 灯头 " +
  controls.heads.length +
  " · 补牌组合 " +
  proposed.length;
const drawn = L.layerGroup().addTo(map);
const signs = new Map<string, L.Icon>();
const codes = new Set([
  "205",
  "206",
  ...markers.flatMap((s) => (s.code && supportedFace(s.code) ? [s.code] : [])),
]);
await Promise.all(
  [...codes].map(async (code) =>
    signs.set(
      code,
      L.icon({
        iconUrl: (await signFace(code)).toDataURL(),
        iconSize: [25, 25],
      }),
    ),
  ),
);
const byId = new Map(city.roads.map((r) => [r.id, r]));
const ways = city.roads
  .map((road) => {
    const points = road.points.map(ll);
    return { road, points, bounds: L.latLngBounds(points) };
  })
  .sort((a, b) => (a.road.layer ?? 0) - (b.road.layer ?? 0));
function popup(pt: L.LatLngExpression, title: string, detail: string) {
  const box = document.createElement("section");
  const bold = document.createElement("strong");
  bold.textContent = title;
  const desc = document.createElement("p");
  desc.textContent = detail;
  box.append(bold, desc);
  L.popup({ autoPan: false }).setLatLng(pt).setContent(box).openOn(map);
}
function redraw() {
  drawn.clearLayers();
  const bounds = map.getBounds().pad(0.1),
    zoom = map.getZoom();
  const labels: L.LatLngTuple[] = [];
  const names = new Set<string>();
  let count = 0;
  for (const { road: r, points, bounds: extent } of ways) {
    if (!bounds.intersects(extent) || (zoom < 14 && r.kind === "service"))
      continue;
    const minor = r.kind === "service" || r.kind === "pedestrian";
    const weight =
      zoom >= 17
        ? Math.max(
            2,
            (roadWidth(r) * 2 ** zoom) /
              (156543.03 * Math.cos((49.028 * Math.PI) / 180)),
          )
        : Math.max(1, (minor ? 1 : 1.75) * 2 ** (zoom - 15));
    const line = L.polyline(points, {
      color: r.roundabout
        ? "#1466df"
        : r.bridge
          ? "#455d78"
          : minor
            ? "#c3cdd6"
            : "#8394a7",
      weight,
      dashArray: r.tunnel ? "5 5" : undefined,
    }).addTo(drawn);
    if (zoom >= 19)
      for (const { point, yaw, paths, scale } of laneArrows(r)) {
        for (const path of paths) {
          const to = (a: number, b = 0) =>
            move(point, yaw, a * scale, b * scale);
          const head = move(point, yaw + path, 1.35 * scale);
          for (const segment of [
            [to(-1.75), point, head],
            [
              move(head, yaw + path, -0.65, -0.38),
              head,
              move(head, yaw + path, -0.65, 0.38),
            ],
          ])
            L.polyline(segment.map(ll), {
              color: "#fff",
              weight: Math.max(1.3, 1.2 * 2 ** (zoom - 19)),
              opacity: 0.95,
              interactive: false,
            }).addTo(drawn);
        }
      }
    line.on("click", (e) => {
      const p = mapPoint(e.latlng);
      let best = Infinity,
        at = 0,
        index = 0;
      for (const s of net.nearby(p)) {
        if (s.road.id !== r.id) continue;
        const pos = local(p, s.a, s.yaw),
          along = clamp(pos.ahead, 0, s.length);
        const gap = Math.hypot(pos.right, pos.ahead - along);
        if (gap < best) {
          best = gap;
          at = along;
          index = s.i;
        }
      }
      if (Number.isFinite(best)) picker.select(r.id, index, at);
    });
    const point = points[Math.floor(points.length / 2)]!;
    if (
      !r.name ||
      minor ||
      names.has(r.name) ||
      !bounds.contains(point) ||
      zoom < 14
    )
      continue;
    if (
      labels.some(
        (p) =>
          map.latLngToLayerPoint(p).distanceTo(map.latLngToLayerPoint(point)) <
          134,
      )
    )
      continue;
    const label = document.createElement("span");
    label.className = "roadname";
    label.textContent = r.name;
    L.marker(point, {
      interactive: false,
      keyboard: false,
      zIndexOffset: -1000,
      icon: L.divIcon({
        className: "street-label",
        html: label,
        iconSize: [150, 20],
      }),
    }).addTo(drawn);
    labels.push(point);
    names.add(r.name);
  }
  if (zoom >= 17 && observed.checked) {
    for (const crossing of net.crossings) {
      const pt = ll(crossing.point);
      if (!bounds.contains(pt)) continue;
      L.circleMarker(pt, {
        color: "#fff",
        weight: 1,
        fillColor: "#623c8b",
        fillOpacity: 1,
        radius: 4,
      })
        .addTo(drawn)
        .on("click", () =>
          popup(
            pt,
            crossing.zebra ? "斑马线" : "过街点",
            "OSM " +
              crossing.node +
              " · " +
              crossing.road.name +
              "\n" +
              controls.describeNode(crossing.node),
          ),
        );
    }
  }
  if (zoom >= 16) {
    for (const s of markers) {
      if (!(s.inference ? inferred : observed).checked) continue;
      const pt: L.LatLngTuple = [s.lat, s.lng];
      if (!bounds.contains(pt)) continue;
      count++;
      const icon = signs.get(s.code ?? "");
      const marker =
        icon && zoom >= 18
          ? L.marker(pt, { icon, keyboard: false })
          : L.circleMarker(pt, {
              radius: zoom >= 18 ? 5 : 3,
              color: "white",
              weight: 1,
              fillColor: icon ? "#1761cb" : "#d78b23",
              fillOpacity: 1,
            });
      marker.addTo(drawn).on("click", () => {
        const name = SIGN_TYPES.find((t) => t.code === s.code)?.zh ?? s.value;
        const street = byId.get(s.candidateWay ?? -1)?.name;
        popup(
          pt,
          (s.inference ? "推断 · " : "") +
            (s.code ? "StVO " + s.code + " · " : "") +
            name,
          signDetails(s, street),
        );
      });
    }
  }
  const seen = new Set<number>();
  if (zoom >= 15 && observed.checked)
    for (const c of net.controls) {
      const pt = ll(c.point);
      if (!bounds.contains(pt) || !c.node || seen.has(c.node)) continue;
      seen.add(c.node);
      const icon =
        c.stop || c.giveWay ? signs.get(c.stop ? "206" : "205") : null;
      const marker = icon
        ? L.marker(pt, { icon, keyboard: false })
        : L.circleMarker(pt, {
            radius: 6,
            color: "#fff",
            weight: 2,
            fillColor: "#00836d",
            fillOpacity: 1,
          });
      marker
        .addTo(drawn)
        .on("click", () =>
          popup(
            pt,
            c.stop ? "STOP" : c.giveWay ? "让行" : "交通信号灯",
            c.road.name +
              " · OSM " +
              c.node +
              "\n" +
              controls.describeNode(c.node!),
          ),
        );
    }
  for (const item of traffic.observations) {
    const mini = item.category === "mini_roundabout";
    const signal = item.category === "signal_node";
    if ((signal || mini) && !observed.checked) continue;
    if (signal && seen.has(Number(item.id))) continue;
    if (!mini && !signal && (!observations.checked || zoom < 18)) continue;
    const pt: L.LatLngTuple = [item.lat, item.lng];
    if (zoom < 15 || !bounds.contains(pt)) continue;
    L.circleMarker(pt, {
      radius: mini ? 9 : signal ? 6 : 3,
      color: mini ? "#1761cb" : signal ? "#00836d" : "#a32a84",
      weight: 2,
      fillOpacity: 0.35,
    })
      .addTo(drawn)
      .on("click", () =>
        popup(
          pt,
          mini ? "小型环岛" : signal ? "交通信号灯" : item.value,
          (item.source === "osm_node" ? "OSM " : "Mapillary ") +
            item.id +
            "\n" +
            controls.describeObservation(item),
        ),
      );
  }
  status.textContent =
    zoom >= 18
      ? "点击标志查看来源和位置依据"
      : zoom >= 16
        ? "附近 " + count + " 条标志记录 · 放大查看牌面"
        : "放大查看交通标志和信号灯";
}
map.on("moveend", redraw);
redraw();
const input = document.querySelector<HTMLInputElement>("#finder input")!;
const names = [
  ...new Set(city.roads.map((r) => r.name).filter(Boolean)),
].sort();
document
  .getElementById("streets")!
  .replaceChildren(...names.map((name) => new Option(name, name)));
input.form!.onsubmit = (e) => {
  e.preventDefault();
  picker.clear();
  const name = input.value.toLowerCase().trim();
  const target =
    names.find((n) => n.toLowerCase() === name) ??
    names.find((n) => n.toLowerCase().includes(name));
  if (!target) {
    status.textContent = "当前范围没有找到这条街";
    return;
  }
  const streets = ways.filter((w) => w.road.name === target);
  map.fitBounds(L.latLngBounds(streets.flatMap((s) => s.points)), {
    maxZoom: 19,
    padding: [45, 45],
  });
};
function cycle(id: string, points: Point[]) {
  let i = 0;
  document.getElementById(id)!.onclick = () => {
    picker.clear();
    map.setView(ll(points[i++ % points.length]!), 19);
  };
}
const rings = city.roads.filter((r) => r.roundabout);
const centers: Point[] = [];
const visited = new Set<number>();
for (const road of rings) {
  if (visited.has(road.id)) continue;
  const nodes = new Set(road.nodeIds);
  const points: Point[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const r of rings)
      if (!visited.has(r.id) && r.nodeIds?.some((n) => nodes.has(n))) {
        r.nodeIds.forEach((n) => nodes.add(n));
        visited.add(r.id);
        points.push(...r.points);
        added = true;
      }
  }
  centers.push([
    points.reduce((sum, p) => sum + p[0], 0) / points.length,
    points.reduce((sum, p) => sum + p[1], 0) / points.length,
  ]);
}
cycle("circles", centers);
cycle(
  "stops",
  net.controls.filter((c) => c.stop).map((c) => c.point),
);
document.getElementById("extent")!.onclick = () => {
  picker.clear();
  map.fitBounds([
    [AREA.south, AREA.west],
    [AREA.north, AREA.east],
  ]);
};
document.getElementById("coverage")!.textContent =
  centers.length +
  " 个环岛 · " +
  model.junctions.rings.filter((r) => r.closed).length +
  " 个可完整绕行";
const selected = new URLSearchParams(location.search).get("pilot");
const params = new URLSearchParams(location.search);
const eventPoint: Point = [Number(params.get("x")), Number(params.get("z"))];
if (
  params.has("x") &&
  params.has("z") &&
  eventPoint.every(Number.isFinite) &&
  Math.hypot(...eventPoint) < 20000
) {
  map.setView(ll(eventPoint), 19);
  L.circleMarker(ll(eventPoint), {
    radius: 10,
    color: "#fff",
    weight: 3,
    fillColor: "#be2037",
    fillOpacity: 1,
  })
    .addTo(map)
    .bindTooltip("复盘位置", { permanent: true });
}
if (selected !== null)
  document
    .querySelectorAll<HTMLButtonElement>("#pilots button")
    [Number(selected)]?.click();
