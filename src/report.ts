import type { Examiner } from "./examiner.ts";
import { ruleVersion } from "./roadRules.ts";
import { analyzeTiming } from "./timing.ts";
const el = (id: string) => document.getElementById(id)!;
function paragraph(parent: HTMLElement, text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  parent.append(p);
  return p;
}

export function showReport(
  examiner: Examiner,
  version: string,
  replay: (t: number) => void,
) {
  const { frames, findings } = examiner;
  const notes = analyzeTiming(frames);
  const errors = findings.filter((f) => f.kind === "error");
  const skips = findings.filter((f) => f.kind === "skip");
  const report = el("report");
  report.replaceChildren();
  report.hidden = el("review").hidden = false;
  el("review").onclick = () => replay(0);

  el("summary").textContent =
    "模拟练习 · " + frames.at(-1)!.t.toFixed(1) + " s";
  el("headline").textContent = errors.length ? "复盘驾驶动作" : "本次驾驶复盘";
  el("headline").parentElement!.classList.toggle("error", errors.length > 0);
  el("reason").textContent =
    "练习错误 " + errors.length + " 项 · 无法评估 " + skips.length + " 项";

  el("advice").textContent =
    "观察记录仅表示按下了模拟按键。路况与配时为模拟，结果仅供练习。";
  function entry(t: number, message: string, detail: string) {
    const row = document.createElement("div");
    const button = document.createElement("button");
    button.textContent = t.toFixed(1) + " s · " + message;
    button.onclick = () => replay(t);
    row.append(button);
    paragraph(row, detail);
    report.append(row);
  }
  for (const f of findings)
    entry(
      f.t,
      (f.kind === "skip" ? "未评估 · " : "") + f.message,
      (f.road || "道路 " + f.way) + " · " + f.basis,
    );

  for (const note of notes) entry(note.t, "观察与等待", note.message);
  paragraph(report, "路线 " + version + " · 规则 " + ruleVersion);
}
