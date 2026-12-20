import { CAR_LENGTH } from "../../config.ts";
import { local } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";

// Metres, measured at the body panels and bumpers, excluding mirrors.
// The simulation and the road models use the same centre as their origin.
export const footprint = {
  car: { length: 4.22, width: 1.78 },
  bus: { length: 12.1, width: 2.52 },
  truck: { length: 9.15, width: 2.49 },
  schoolBus: { length: 6.54, width: 2.06 },
  bicycle: { length: 1.76, width: 0.67 },
  pedestrian: { length: 0.6, width: 0.64 },
};
export type TrafficKind = keyof typeof footprint;
export const driver = { length: CAR_LENGTH, width: 1.74 };

type Size = typeof driver;
type Pose = { p: Point; yaw: number };

// Half extents of the other rectangle projected onto the observer's axes.
export function projected(size: Size, angle: number) {
  const cos = Math.abs(Math.cos(angle)),
    sin = Math.abs(Math.sin(angle));
  return {
    front: (size.length * cos + size.width * sin) / 2,
    side: (size.width * cos + size.length * sin) / 2,
  };
}

function separated(a: Pose, size: Size, b: Pose, other: Size) {
  const { ahead, right } = local(b.p, a.p, a.yaw);
  const { front, side } = projected(other, b.yaw - a.yaw);
  return (
    Math.abs(ahead) >= size.length / 2 + front ||
    Math.abs(right) >= size.width / 2 + side
  );
}

// Test both pairs of axes. A crossing bus can hit the driver with its tail
// after its centre has already left the lane.
export function overlaps(
  ego: Pose,
  box: Size,
  actor: Pose & { kind: TrafficKind },
) {
  const size = footprint[actor.kind];
  return !separated(ego, box, actor, size) && !separated(actor, size, ego, box);
}

export function touchesDriver(ego: Pose, actor: Pose & { kind: TrafficKind }) {
  return overlaps(ego, driver, actor);
}
