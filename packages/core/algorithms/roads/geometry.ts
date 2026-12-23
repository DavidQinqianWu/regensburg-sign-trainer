import type { Point } from "../../data/roads.ts";
import type { LatLng } from "./geo.ts";

export const clamp = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, n));
export const delta = (a: number, b: number) =>
  Math.atan2(Math.sin(a - b), Math.cos(a - b));
export const bearing = (a: Point, b: Point) =>
  Math.atan2(b[0] - a[0], a[1] - b[1]);
export const distance = (a: Point, b: Point) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
export function move(
  [x, z]: Point,
  yaw: number,
  forward: number,
  right = 0,
): Point {
  return [
    x + Math.sin(yaw) * forward + Math.cos(yaw) * right,
    z - Math.cos(yaw) * forward + Math.sin(yaw) * right,
  ];
}
export function local(p: Point, origin: Point, yaw: number) {
  const x = p[0] - origin[0],
    z = p[1] - origin[1];
  return {
    ahead: x * Math.sin(yaw) - z * Math.cos(yaw),
    right: x * Math.cos(yaw) + z * Math.sin(yaw),
  };
}
export function mapPoint(q: LatLng): Point {
  return [(q.lng - 12.13) * 72945, (49.028 - q.lat) * 111195];
}
export function placeOf([x, z]: Point): LatLng {
  return { lat: 49.028 - z / 111195, lng: 12.13 + x / 72945 };
}
