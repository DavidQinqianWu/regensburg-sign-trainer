import { distance, mapPoint } from "../algorithms/roads/geometry.ts";
import type { Network } from "../algorithms/roads/network.ts";
import { bus16In, bus16Out, type Journey } from "./journeys.ts";

// Starting points on real streets. The coordinates pick the segment, so a
// new data export cannot silently move a start to a different place.
export const places: {
  id: string;
  way: number;
  lat: number;
  lng: number;
  reverse: boolean;
  label: string;
  description: string;
  /** A drive with a destination: the trainer then shows the way. */
  journey?: Journey;
}[] = [
  { id: "tuev", way: 995622681, lat: 49.02905, lng: 12.1259, reverse: false, label: "TÜV 考场门口 · Donaustaufer Straße", description: "实际路考的起点和终点一带。先熟悉这条主街的车道和两侧路口。" },
  { id: "bus16", way: 24625266, lat: 48.93461, lng: 12.0499, reverse: true, label: "16 路公交 · Bad Abbach → Hauptbahnhof", description: "从 Bad Abbach 市中心出发，沿 16 路公交经 Graßlfing、Großberg 和 Kumpfmühl 开到火车站。每个路口都有指路，并显示下一站。", journey: bus16In },
  { id: "kuehberg", way: 5019558, lat: 48.94078, lng: 12.04744, reverse: false, label: "16 路公交 · 从 Bad Abbach Kühberg 站前", description: "从 Kühberg 站前的环岛后出发，上 B 16，沿 16 路公交开到火车站，全程有指路。", journey: bus16In },
  { id: "kumpfmuehl", way: 129776111, lat: 49.00543, lng: 12.08591, reverse: false, label: "16 路公交 · 从 Kumpfmühler Straße", description: "16 路公交的最后一段：经 Theresienkirche 和 Kumpfmühler Brücke 开到火车站。沿街房屋按街景照片还原。", journey: bus16In },
  { id: "bridge", way: 37802473, lat: 49.0208, lng: 12.0977, reverse: false, label: "石桥旁 · Thundorferstraße", description: "石桥只许步行和骑车，所以从桥头南边最近的街出发，左边是多瑙河。" },
  { id: "station", way: 1001520838, lat: 49.0126, lng: 12.0981, reverse: true, label: "Hauptbahnhof → Bad Abbach · 16 路公交", description: "从火车站前向西出发，沿 16 路公交经 Kumpfmühl、Großberg 和 Graßlfing 开到 Bad Abbach 市中心，全程有指路。", journey: bus16Out },
  { id: "nibelungen", way: 11841675, lat: 49.0239, lng: 12.1133, reverse: false, label: "Nibelungenbrücke · 过多瑙河", description: "多车道进城大桥，练保持车道和提前选道。" },
  { id: "residential", way: 5098134, lat: 49.0238, lng: 12.1173, reverse: true, label: "Gärtnerstraße · 30 区居民街", description: "窄街道和多个无标志路口，练右先行和低速观察。" },
  { id: "oldtown", way: 5432201, lat: 49.0246, lng: 12.0792, reverse: false, label: "Westendstraße · 步行优先街", description: "全程步行速度，离开时要让所有人先行。" },
  { id: "odessa", way: 253066923, lat: 49.027, lng: 12.1383, reverse: false, label: "Odessa-Ring · 三车道主干道", description: "单向三车道，练变道、选道和信号灯。" },
  { id: "university", way: 5234048, lat: 48.9976, lng: 12.0906, reverse: false, label: "Universitätsstraße · 大学区", description: "双向分隔的城市干道，连续路口和坡道。" },
  { id: "roundabout", way: 40544711, lat: 49.0264, lng: 12.1375, reverse: false, label: "Odessa-Ring 南端 · 环岛前", description: "驶向大型环形路口，练进出环岛和转向灯。" },
  { id: "pilsen", way: 326367403, lat: 49.0392, lng: 12.1332, reverse: false, label: "Pilsen-Allee · 城外 70", description: "北面出城的长距离道路，练城外车速和进出建成区。" },
  { id: "mattinger", way: 308932947, lat: 48.9935, lng: 12.0452, reverse: false, label: "Mattinger Straße · 沿河乡村路", description: "南面多瑙河谷的乡村路，弯道多，练弯前减速。" },
  { id: "nuernberger", way: 22689107, lat: 49.0285, lng: 12.0382, reverse: false, label: "Nürnberger Straße · 城外 100", description: "城西的普通公路，限速 100，没有中央隔离。" },
  { id: "a3-entry", way: 16956896, lat: 49.0089, lng: 12.0594, reverse: false, label: "A 93 匝道 · 高速汇入", description: "从匝道加速汇入主线，主线车辆优先。" },
  { id: "a3", way: 320097807, lat: 48.9926, lng: 12.1121, reverse: false, label: "A 3 · 高速公路", description: "三车道高速，练车距、变道和驶离。" },
  { id: "a93-exit", way: 365968092, lat: 49.0385, lng: 12.0921, reverse: false, label: "A 93 · 高速出口前", description: "出口就在前方，练打灯、进减速道和减速。" },
];

// Any street can be a start: "w<way>.<segment>.<metres>", with a trailing "r"
// for driving against the direction in which the way was drawn.
const custom = /^w(\d{1,12})\.(\d{1,4})\.(\d{1,5})(r?)$/;
export function customPlace(way: number, segment: number, at: number, reverse: boolean) {
  return `w${way}.${segment}.${Math.floor(at)}${reverse ? "r" : ""}`;
}
export function placeLabel(net: Network, id: string) {
  const place = places.find((p) => p.id === id);
  if (place) return place.label;
  const way = Number(custom.exec(id)?.[1]);
  return net.roads.find((r) => r.id === way)?.name || "自选起点";
}

export function placeStart(net: Network, id: string) {
  const match = custom.exec(id);
  if (match) {
    const [way, segment, metres] = match.slice(1, 4).map(Number) as [number, number, number];
    const s = net.segments.find((s) => s.road.id === way && s.i === segment);
    return s && { way, reverse: match[4] === "r", segment, at: Math.min(metres, s.length) };
  }
  const place = places.find((p) => p.id === id);
  if (!place) return;
  const p = mapPoint(place);
  let best: { segment: number; at: number } | undefined,
    gap = 60;
  for (const s of net.segments) {
    if (s.road.id !== place.way) continue;
    const n = Math.max(1, Math.round(s.length / 2));
    for (let k = 0; k <= n; k++) {
      const at = (s.length * k) / n;
      const q: [number, number] = [s.a[0] + Math.sin(s.yaw) * at, s.a[1] - Math.cos(s.yaw) * at];
      const d = distance(p, q);
      if (d < gap) {
        gap = d;
        best = { segment: s.i, at };
      }
    }
  }
  return best && { way: place.way, reverse: place.reverse, ...best };
}
