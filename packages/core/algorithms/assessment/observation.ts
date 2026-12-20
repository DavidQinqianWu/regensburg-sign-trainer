import type { Frame, View } from "./examiner.ts";
import { delta } from "../roads/geometry.ts";

// Training inputs only. A shoulder key has to last at least as long as
// the camera takes to reach the side window. No inference of actual gaze.
export const shoulderSeconds = 0.165;
const mirrorSeconds = 0.1;
const lookback = 5;

const viewLabels = {
  chase: "",
  rear: "内后视镜",
  leftMirror: "左后视镜",
  rightMirror: "右后视镜",
  leftShoulder: "左侧过肩",
  rightShoulder: "右侧过肩",
};

// The tick confirms only this continuous look. Whether it was early enough
// is determined later, once the manoeuvre is known.
export function observationCue(
  view: View | "side",
  frames: Frame[],
  index: number,
  time: number,
  feedback: boolean,
) {
  if (view === "side" || view === "chase") return "";
  const label = viewLabels[view];
  if (!feedback) return label;
  const minimum = view.endsWith("Shoulder") ? shoulderSeconds : mirrorSeconds;
  for (let i = index; i >= 0; i--) {
    const f = frames[i]!;
    if (f.view !== view || f.speed < 0) break;
    if (time - f.t + 1e-6 >= minimum) return label + " ✓";
  }
  return label;
}

// The exit is only identified part-way through a turn. Walk the recorded
// headings back to the start of this sweep. A lane change may already be
// counter-steering when its centre enters the next lane.
function motionStart(
  frames: Frame[],
  from: number,
  time: number,
  yaw: number,
  side: number,
) {
  let onset = time,
    sweep = 0,
    next = time;
  for (let i = frames.length - 1; i >= from; i--) {
    const f = frames[i]!;
    if (time - f.t > lookback || next - f.t > 0.25 || f.speed < 0) break;
    if (sweep > 0.03 && onset - f.t > 0.25) break;
    const change = side * delta(yaw, f.yaw);
    if (change < -0.001 && sweep > 0.01) break;
    if (change > 0.0001) {
      sweep += change;
      onset = f.t;
    }
    if (f.speed === 0) break;
    yaw = f.yaw;
    next = f.t;
  }
  return sweep > 0.03 ? onset : time;
}

// Every view transition is a recorded frame, including press and release
// between animation ticks. Do not let several taps add up to a single look.
export function checkObservation(
  frames: Frame[],
  from: number,
  time: number,
  yaw: number,
  side: number,
  label: string,
  signalValid: boolean,
  log: (message: string, basis: string) => void,
) {
  const onset = motionStart(frames, from, time, yaw, side);
  const stamp = "模拟动作 · " + label + "约从 " + onset.toFixed(2) + " s 开始";
  function check(name: string, minimum: number, ...allowed: View[]) {
    let end = time,
      rightmost = time;
    let late: number | undefined,
      longest = 0;
    for (let i = frames.length - 1; i >= from; i--) {
      const f = frames[i]!;
      if (onset - f.t >= lookback || f.speed < 0) break;
      if (rightmost - f.t > 2) break;
      if (allowed.includes(f.view)) {
        if (f.t >= onset) late = f.t;
        const held = Math.min(end, onset) - f.t;
        if (held + 1e-6 >= minimum) return;
        longest = Math.max(longest, held);
      }
      rightmost = f.t;
      if (frames[i - 1]?.view !== f.view) end = f.t;
    }
    if (longest > 0)
      log(
        label + name + "时间过短",
        stamp +
          "，动作前连续观察 " +
          longest.toFixed(2) +
          " s，训练要求至少 " +
          minimum +
          " s",
      );
    else if (late !== undefined)
      log(
        label + name + "过晚",
        stamp + "，" + late.toFixed(2) + " s 才开始观察",
      );
    else log(label + "前缺少" + name, stamp + "，此前 5 秒没有对应的观察记录");
  }
  check(
    "后视镜观察",
    mirrorSeconds,
    side < 0 ? "leftMirror" : "rightMirror",
    "rear",
  );
  check(
    "过肩观察",
    shoulderSeconds,
    side < 0 ? "leftShoulder" : "rightShoulder",
  );
  // The caller has already checked the approach and the exit. Check the
  // intervening time too, ignoring toggles with no elapsed simulation time.
  if (!signalValid) return;
  let end = time;
  let interrupted = false;
  for (let i = frames.length - 1; i >= from; i--) {
    const f = frames[i]!;
    if (f.t <= onset) {
      if (f.indicator !== side)
        log(label + "转向灯开启过晚", stamp + "，转向后才打开对应转向灯");
      else if (interrupted)
        log(
          label + "时未保持正确转向灯",
          stamp + "，转向途中曾关闭或切换方向灯",
        );
      break;
    }
    if (end > f.t && f.indicator !== side) interrupted = true;
    end = f.t;
  }
}
