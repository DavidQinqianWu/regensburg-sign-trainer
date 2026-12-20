import { clamp } from "./roads.ts";
import { mirrorTargets } from "./sideMirrors.ts";

export type Look = { yaw: number; pitch: number };
const degree = Math.PI / 180;
const forward: Look = { yaw: 0, pitch: 0 };

export const defaultSensitivity = 1.6;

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
  if (Math.abs(look.pitch) <= 25 * degree && Math.abs(look.yaw) >= 95 * degree)
    return look.yaw < 0 ? "leftShoulder" : "rightShoulder";
  return "chase";
}

// Relative movement lets the driver turn both ways without hitting the
// screen edge. If the browser denies pointer lock, use the canvas centre.
export function mouseLook(
  canvas: HTMLCanvasElement,
  button: HTMLElement,
  enabled: () => boolean,
  sensitivity = defaultSensitivity,
) {
  let look: Look | undefined;
  let fallback = false;
  function show(next?: Look) {
    look = next;
    button.setAttribute("aria-pressed", String(!!look));
    button.textContent = !look
      ? "鼠标环视"
      : fallback
        ? "单击退出环视"
        : "单击回正 · Esc 退出";
  }
  function stop() {
    fallback = false;
    show();
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  }
  function useFallback() {
    if (!enabled()) return;
    fallback = true;
    show(forward);
  }
  async function activate() {
    if (!enabled()) return;
    if (fallback) return stop();
    if (look) return show(forward);
    try {
      await canvas.requestPointerLock();
    } catch {
      useFallback();
    }
  }
  button.onclick = activate;
  canvas.addEventListener("click", (e) => {
    if (!e.pointerType || e.pointerType === "mouse") void activate();
  });
  document.addEventListener("pointerlockerror", useFallback);
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement !== canvas || !enabled()) stop();
    else show(forward);
  });
  document.addEventListener("mousemove", (e) => {
    if (!look || !enabled()) return;
    if (fallback) {
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width - 0.5;
      const y = (e.clientY - rect.top) / rect.height - 0.5;
      look = pan(forward, x * 1200, y * 540, sensitivity);
    } else look = pan(look, e.movementX, e.movementY, sensitivity);
  });
  return {
    stop,
    get look() {
      return look;
    },
  };
}
