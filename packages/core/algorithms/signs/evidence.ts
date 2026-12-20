import type { Marker } from "../../data/traffic.ts";

const directionLabels = {
  feature: "来源朝向",
  camera: "用相机方向近似",
  estimate: "由道路估算",
  unknown: "朝向未知",
  manual: "人工修正朝向",
};
const reasons = {
  category: "牌面不同",
  road: "不同道路",
  heading: "朝向不符",
  uncertain: "待确认",
  undated: "未记录时间",
  historical: "历史记录",
  consistent: "同向匹配",
};
export const inferredDirection = (s: Marker) =>
  s.direction === "estimate" || s.direction === "camera";

export function signStatus(s: Marker) {
  if (
    s.match?.alternatives.length ||
    s.match?.controls.some((c) =>
      ["category", "road", "heading"].includes(c.reason),
    )
  )
    return "候选冲突";
  if (s.heading === null || s.direction === "unknown") return "朝向不明";
  if (
    inferredDirection(s) ||
    s.candidateWay === null ||
    !s.code ||
    s.match?.controls.some((c) => c.reason !== "consistent")
  )
    return "待核查";
  return "已匹配";
}
export function signCounts(signs: Marker[]) {
  const counts = { 已匹配: 0, 待核查: 0, 朝向不明: 0, 候选冲突: 0 };
  for (const s of signs) counts[signStatus(s)]++;
  return counts;
}
export function signDetails(s: Marker, street?: string) {
  if (s.inference) {
    const c = s.inference;
    return [
      "推断补牌 · 无现场确认",
      c.basis,
      (street ?? "道路") + " #" + c.way + " · " + Math.round(c.heading) + "°",
      "规则 " + c.version,
      c.evidence.join(" · "),
    ].join("\n");
  }
  const m = s.match;
  return [
    (s.id.startsWith("osm-") ? "OSM " : "Mapillary ") +
      s.id.replace(/^osm-/, "") +
      " · " +
      (s.observed?.slice(0, 10) ?? "时间未知"),
    signStatus(s) +
      " · " +
      directionLabels[s.direction] +
      (s.heading !== null ? " " + Math.round(s.heading) + "°" : ""),
    s.correctionId && "人工修正 #" + s.correctionId,
    s.candidateWay
      ? (street || "道路") +
        " #" +
        s.candidateWay +
        " · 横距约 " +
        s.offset +
        " m"
      : "未关联道路",
    m?.lanes?.length
      ? "适用车道 " + m.lanes.map((i) => i + 1).join("、")
      : "适用车道未知",
    s.stack && s.stack.length > 1 && "同杆 " + s.stack.join(" / "),
    m?.supplementOf && "可能附属于 " + m.supplementOf,
    m?.alternatives.length && "其他候选道路 " + m.alternatives.join("、"),
    ...(m?.controls.map(
      (c) => "OSM " + c.node + " · " + c.distance + " m · " + reasons[c.reason],
    ) ?? []),
    s.value,
  ]
    .filter(Boolean)
    .join("\n");
}
