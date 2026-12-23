import { clamp } from "../roads/geometry.ts";

export type Look = { yaw: number; pitch: number };
const degree = Math.PI / 180;
export const forward: Look = { yaw: 0, pitch: 0 };
export const defaultSensitivity = 1.6;

// Driver and mirrors share the cabin's local coordinates. The right mirror
// is further from the driver's eye, so its viewing angles differ from the left.
export const eyePosition = [-0.36, 1.35, -0.23] as const;
export const forwardPitch = -0.035;
export const mirrorTargets = [-1, 1].map((side) => {
  const position = [side * 1.06, 1.19, -0.55] as const;
  const dx = position[0] - eyePosition[0];
  const dy = position[1] - eyePosition[1];
  const dz = position[2] - eyePosition[2];
  return {
    side,
    position,
    yaw: Math.atan2(dx, -dz),
    pitch: Math.asin(dy / Math.sqrt(dx * dx + dy * dy + dz * dz)) - forwardPitch,
  };
});

export function pan(
  look: Look,
  dx: number,
  dy: number,
  sensitivity = defaultSensitivity,
): Look {
  return {
    yaw: clamp(
      look.yaw + dx * 0.004 * sensitivity,
      -125 * degree,
      125 * degree,
    ),
    pitch: clamp(
      look.pitch - dy * 0.003 * Math.sqrt(sensitivity),
      -45 * degree,
      40 * degree,
    ),
  };
}

export function mouseView(look: Look) {
  // Count a deliberate look near the centre, not a mirror at the edge
  // of a wide screen. A level horizontal sweep works on both sides.
  for (const mirror of mirrorTargets) {
    if (
      Math.abs(look.yaw - mirror.yaw) <= 13 * degree &&
      Math.abs(look.pitch - mirror.pitch) <= 15 * degree
    )
      return mirror.side < 0 ? "leftMirror" : "rightMirror";
  }
  // Beyond the mirror the side window fills the screen, so the blind spot
  // is in view. Leave no angle in between that counts as neither.
  if (Math.abs(look.pitch) <= 35 * degree && Math.abs(look.yaw) >= 78 * degree)
    return look.yaw < 0 ? "leftShoulder" : "rightShoulder";
  return "chase";
}
