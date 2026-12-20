import { laneWidth, lanesFor } from "../roads/lanes.ts";
import { bearing, distance, local, move } from "../roads/geometry.ts";
import type { Network } from "../roads/network.ts";

export const labels = ["左转", "直行", "右转"];
const routes = [
  { id: 253066923, exit: 83250007, lane: 1, target: 0, run: 43 },
  { id: 402789644, exit: 705296338, lane: 3, target: 1, run: 37 },
  { id: 211531924, exit: -995622674, lane: 3, target: 1, run: 34 },
  { id: 1194469971, exit: 148688857, lane: 0, target: 1, run: 33 },
  { id: 995622674, exit: 211531925, lane: 0, target: -1, run: 33 },
  { id: 401007157, exit: -995622676, lane: 1, target: 1, run: 36 },
  { id: 5098134, exit: 894539605, lane: 0, target: -1, run: 27 },
  { id: 253066923, exit: 240615971, lane: 2, target: 1, run: 44 },
];

export function buildLessons(net: Network) {
  return routes.map((l) => {
    // A negative ID means the exit follows the OSM way in reverse.
    const exit = net.roads.find((r) => r.id === Math.abs(l.exit));
    const control = net.controls.find((c) => c.road.id === l.id);
    if (!control) throw Error("Missing lesson control on way " + l.id);
    if (!exit) throw Error("Missing lesson exit way " + l.exit);
    const points = l.exit < 0 ? [...exit.points].reverse() : exit.points;
    const lanes = lanesFor(exit, l.exit < 0).length;
    const width = laneWidth(exit);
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
          control,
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
}

export type Lesson = ReturnType<typeof buildLessons>[number];

// A signal facing this exercise can sit just before its finish gate. Controls
// facing back towards the junction belong to the opposite direction.
export function exitSignal(net: Network, lesson: Lesson) {
  return net.controls.find((c) => {
    if (c.stop || c.giveWay || c.road.id !== Math.abs(lesson.exit))
      return false;
    const { ahead } = local(lesson.gate, c.point, c.yaw);
    return Math.cos(c.yaw - lesson.yaw) > 0.85 && ahead >= 0 && ahead <= 14;
  });
}
