import {
  defaultSensitivity,
  forward,
  pan,
  type Look,
} from "#core/algorithms/driving/look.ts";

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
