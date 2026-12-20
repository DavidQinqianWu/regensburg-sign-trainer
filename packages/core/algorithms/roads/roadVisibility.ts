import { roadWidth } from "./lanes.ts";
import { distance, local } from "./geometry.ts";
import type { Network } from "./network.ts";
import type { Point, Road } from "../../data/roads.ts";

export function roadLayer(road: Road) {
  return road.layer ?? (road.tunnel ? -1 : road.bridge ? 1 : 0);
}

// Cut away overlapping surfaces on other layers without inventing deck heights.
export function createRoadCutaway(
  net: Network,
  center: Point,
  activeLayer: number,
) {
  const spans =
    activeLayer === 0
      ? undefined
      : net.segments.filter(
          (s) =>
            roadLayer(s.road) === activeLayer &&
            distance(s.a, center) < 350 + s.length,
        );
  return function isHidden(point: Point, road: Road) {
    const layer = roadLayer(road);
    if (layer === activeLayer) return false;
    if (layer < 0 && activeLayer >= 0) return true;
    return (spans ?? net.nearby(point)).some((s) => {
      if (roadLayer(s.road) !== activeLayer) return false;
      const { ahead, right } = local(point, s.a, s.yaw);
      return (
        ahead > 0 && ahead < s.length && Math.abs(right) < roadWidth(s.road) / 2
      );
    });
  };
}
