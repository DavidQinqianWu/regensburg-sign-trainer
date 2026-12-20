import { roadWidth } from "../algorithms/roads/lanes.ts";
import {
  bearing,
  clamp,
  delta,
  distance,
  local,
  move,
} from "../algorithms/roads/geometry.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Point, Road } from "../data/roads.ts";

const preview = 70;
const free = () => ({ direction: "自由驾驶", path: [] as Point[] });

export function practiceGuide(net: Network, street?: string | null) {
  // The two passes through the signalised crossing belong to different
  // legs. Use the shared nodes of practiceMap, not street names or sizes.
  const [south, north, across, outer, ring, northEnd] = net.roads;
  if (!south || !north || !across || !outer || !ring?.roundabout || !northEnd)
    return free;
  const shared = (road: Road, point: Point) =>
    road.points.findIndex((p) => distance(p, point) < 1e-4);
  const center = shared(across, south.points.at(-1)!);
  const top = shared(outer, northEnd.points.at(-1)!);
  const left = shared(outer, across.points[0]!);
  const bottom = shared(outer, south.points[0]!);
  const entry = shared(ring, outer.points[0]!);
  const zebra = across.crossings?.find((c) => c.zebra)?.index;
  if (Math.min(center, top, left, bottom, entry) < 0 || zebra === undefined)
    return free;

  function leg(road: Road, points: Point[], near: string, far = "沿路直行") {
    const segments = [];
    let remaining = 0;
    for (let i = points.length - 1; i > 0; i--) {
      const a = points[i - 1]!,
        b = points[i]!,
        length = distance(a, b);
      remaining += length;
      segments.push({
        road,
        a,
        b,
        yaw: bearing(a, b),
        length,
        near,
        far,
        remaining,
      });
    }
    return segments.reverse();
  }
  // Street previews can start on the approach across the junction. Route
  // through to the selected street instead of following the default lap.
  const inspection = () => {
    if (street === "stone") {
      const target = net.roads.find((r) => r.id === 10)!;
      return [
        ...leg(
          across,
          across.points.slice(0, zebra + 1).reverse(),
          "直行进入石板巷",
        ),
        ...leg(
          target,
          target.points.toReversed(),
          "驶出交通安宁区",
          "步行速度 · 注意行人",
        ),
      ];
    }
    if (street === "garden") {
      const school = net.roads.find((r) => r.id === 7)!,
        target = net.roads.find((r) => r.id === 11)!;
      return [
        ...leg(school, school.points.slice(-3), "直行进入花园街"),
        ...leg(target, target.points.slice(0, 3), "留意右侧南苑街来车"),
      ];
    }
    if (street === "alley") {
      const target = net.roads.find((r) => r.id === 9)!;
      const gate = shared(outer, target.points[0]!);
      return [
        ...leg(outer, outer.points.slice(gate - 1, gate + 1), "右转进入月牙巷"),
        ...leg(target, target.points, "出巷让行", "沿单行道行驶"),
      ];
    }
  };
  const approach = inspection();
  const route = approach ?? [
    ...leg(south, south.points, "建议走右道直行"),
    ...leg(north, north.points, "左道结束 · 留意合流"),
    ...leg(northEnd, northEnd.points, "STOP 停稳后右转"),
    ...leg(
      outer,
      outer.points.slice(0, top + 1).reverse(),
      "环岛第一出口",
      "沿外环行驶",
    ),
    ...leg(ring, ring.points.slice(entry), "第一出口驶出"),
    ...leg(across, across.points.slice(center).reverse(), "路口直行"),
    ...leg(
      across,
      across.points.slice(zebra, center + 1).reverse(),
      "直行 · 留意斑马线",
    ),
    ...leg(across, across.points.slice(0, zebra + 1).reverse(), "前方左转"),
    ...leg(
      outer,
      outer.points.slice(left, bottom + 1),
      "左转回中心",
      "沿外环行驶",
    ),
  ];
  if (
    route.some(
      (s, i) =>
        (i + 1 < route.length || !approach) &&
        distance(s.b, route[(i + 1) % route.length]!.a) > 1e-4,
    )
  )
    return free;

  return (p: Point, yaw: number, road: Road) => {
    // Match afresh after a detour. The nearest street alone can be the
    // perpendicular one in the middle of a junction, so only use it to break ties.
    let index = -1,
      at = 0,
      best = Infinity;
    for (const [i, s] of route.entries()) {
      const angle = Math.abs(delta(yaw, s.yaw));
      if (angle >= Math.PI * 0.3) continue;
      const { ahead, right } = local(p, s.a, s.yaw);
      const along = clamp(ahead, 0, s.length);
      const gap = Math.hypot(right, ahead - along);
      if (gap > roadWidth(s.road) / 2 + 0.25) continue;
      const score = gap + angle + (road.id === s.road.id ? 0 : 0.1);
      if (score < best) {
        best = score;
        index = i;
        at = along;
      }
    }
    const start = route[index];
    if (!start) return free();
    const direction = start.remaining - at <= preview ? start.near : start.far;
    const path = [move(start.a, start.yaw, at)];
    let remaining = preview;
    for (let i = 0; i < route.length && remaining > 0; i++) {
      if (approach && index + i >= route.length) break;
      const s = route[(index + i) % route.length]!;
      const take = Math.min(remaining, s.length - at);
      if (take > 1e-6) path.push(move(s.a, s.yaw, at + take));
      remaining -= take;
      at = 0;
    }
    return { direction, path };
  };
}
