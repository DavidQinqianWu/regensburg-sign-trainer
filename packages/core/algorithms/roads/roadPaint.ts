import { bearing, distance, move } from "./geometry.ts";
import type { Point, Road } from "../../data/roads.ts";
import { lanesFor, roadWidth } from "./lanes.ts";

// Positions are estimates along the mapped polyline, never extended across
// the end of a way. Arrow lists are ordered from the driver's left.
export function laneArrows(road: Road) {
  const arrows: {
    point: Point;
    yaw: number;
    paths: number[];
    scale: number;
  }[] = [];
  for (const reverse of [false, true]) {
    const turn = reverse ? road.back : road.turn;
    if (!turn?.length) continue;
    const lanes = lanesFor(road, reverse);
    const stop = road.controls?.find((c) => c.reverse === reverse);
    const end = stop?.index ?? (reverse ? 0 : road.points.length - 1);
    const step = reverse ? 1 : -1;
    let offset = 0;
    for (let i = end; road.points[i + step] && offset < 24; i += step) {
      const a = road.points[i + step]!,
        b = road.points[i]!;
      const length = distance(a, b);
      const yaw = bearing(a, b);
      for (const d of [9, 24]) {
        if (d <= offset || d > offset + length) continue;
        for (const lane of lanes) {
          const paths = lane.turns.flatMap((t) => {
            if (t === "through") return [0];
            const match = t.match(/^(slight_|sharp_)?(left|right)$/);
            if (!match) return [];
            const angle =
              match[1] === "slight_"
                ? Math.PI / 4
                : match[1] === "sharp_"
                  ? (2 * Math.PI) / 3
                  : Math.PI / 2;
            return [match[2] === "left" ? -angle : angle];
          });
          if (paths.length)
            arrows.push({
              point: move(b, yaw, offset - d, lane.offset),
              yaw,
              paths,
              scale: Math.min(1, lane.width / 3.2),
            });
        }
      }
      offset += length;
    }
  }
  return arrows;
}

export function zebraOffsets(road: Road) {
  const edge = roadWidth(road) / 2;
  const count = Math.floor(edge * 2);
  return Array.from({ length: count }, (_, i) => i - (count - 1) / 2);
}
