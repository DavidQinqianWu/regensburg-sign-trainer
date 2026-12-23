import type { Examiner } from "#core/algorithms/assessment/examiner.ts";
import {
  lookback,
  type Observed,
} from "#core/algorithms/assessment/observation.ts";

type Guide = Examiner["lookGuide"];

// The steps to look before a signalled turn, and how long the looks count.
export function guideText(guide: NonNullable<Guide>) {
  const side = guide.side < 0 ? "左" : "右";
  const step = (state: Observed, name: string, todo: string) => ({
    done: typeof state === "number",
    text:
      typeof state === "number"
        ? name + " ✓"
        : name + (state === "expired" ? " · 已超过 5 秒，再看一次" : " · " + todo),
  });
  const { mirror, shoulder } = guide;
  const steps = [
    step(mirror, side + "后视镜", "鼠标向" + side + "移到镜子"),
    step(shoulder, side + "侧过肩", "继续向" + side + "转头看侧窗"),
  ];
  const left =
    typeof mirror === "number" && typeof shoulder === "number"
      ? Math.min(mirror, shoulder)
      : undefined;
  return { steps, left, share: left === undefined ? 0 : left / lookback };
}

export function lookGuide(root: HTMLElement) {
  const rows = [...root.querySelectorAll("li")];
  const go = root.querySelector("p")!;
  const bar = root.querySelector<HTMLElement>("i")!;
  return (guide: Guide) => {
    root.hidden = !guide;
    if (!guide) return;
    const { steps, left, share } = guideText(guide);
    steps.forEach(({ done, text }, i) => {
      rows[i]!.classList.toggle("done", done);
      if (rows[i]!.textContent !== text) rows[i]!.textContent = text;
    });
    const message =
      left === undefined
        ? "先看完再转"
        : "可以转了，" + Math.ceil(left) + " 秒内开始";
    if (go.textContent !== message) go.textContent = message;
    root.classList.toggle("ready", left !== undefined);
    bar.style.width = share * 100 + "%";
  };
}
