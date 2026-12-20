import type { Examiner } from "#core/algorithms/assessment/examiner.ts";
import { ruleVersion } from "#core/algorithms/roads/roadRules.ts";
import { analyzeTiming } from "#core/algorithms/assessment/timing.ts";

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
  const { frames, findings, collision, clearCrossings } = examiner;
  const notes = analyzeTiming(frames);
  const errors = findings.filter((f) => f.kind === "error");
  const skips = findings.filter((f) => f.kind === "skip" && !f.collision);
  const report = el("report");
  report.replaceChildren();
  report.hidden = el("review").hidden = false;

  el("summary").textContent =
    "模拟练习 · " + frames.at(-1)!.t.toFixed(1) + " s";
  el("headline").textContent =
    collision?.message ?? (errors.length ? "复盘驾驶动作" : "本次驾驶复盘");
  el("headline").parentElement!.classList.toggle(
    "error",
    !!collision || errors.length > 0,
  );
  el("reason").textContent = collision
    ? collision.road + " · " + collision.basis
    : "练习错误 " + errors.length + " 项 · 无法评估 " + skips.length + " 项";

  el("advice").textContent = collision
    ? "练习已在碰撞时停止。点击回看，检查接近速度、车距和制动时机。"
    : "观察记录仅反映模拟视角。结果只涵盖本次可评估的动作。";
  el("review").textContent = collision ? "回看碰撞" : "回放驾驶";
  el("review").onclick = () => replay(collision?.t ?? 0);
  function entry(t: number, message: string, detail: string) {
    const row = document.createElement("div");
    const button = document.createElement("button");
    button.textContent = t.toFixed(1) + " s · " + message;
    button.onclick = () => replay(t);
    row.append(button);
    paragraph(row, detail);
    report.append(row);
  }
  const entries = [
    ...findings.map((f) => ({
      t: f.t,
      message:
        (f.kind === "skip" && !f.collision ? "未评估 · " : "") + f.message,
      detail: (f.road || "道路 " + f.way) + " · " + f.basis,
    })),
    ...clearCrossings.map((c) => ({
      t: c.t,
      message: "通过路权观察点",
      detail: c.basis,
    })),
    ...notes.map((n) => ({ t: n.t, message: "观察与等待", detail: n.message })),
  ];
  for (const item of entries.sort((a, b) => a.t - b.t))
    entry(item.t, item.message, item.detail);
  paragraph(report, "路线 " + version + " · 规则 " + ruleVersion);
}
