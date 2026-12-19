import type { Examiner } from "./examiner.ts";
import type { Mode } from "./driveOptions.ts";
import { ruleVersion } from "./roadRules.ts";
import {
  analyzeTiming,
  trainingTrends,
  type PracticeAttempt,
} from "./timing.ts";
import type { Point } from "./roads.ts";

const el = (id: string) => document.getElementById(id)!;
const historyKey = "regensburg.practice.v1";
const lastKey = "regensburg.lastExam.v1";
type Meta = {
  mode: Mode;
  id: string;
  seed: number;
  version: string;
  completed: boolean;
  save: boolean;
};

function savedAttempts() {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey) ?? "[]");
    return (Array.isArray(data) ? data : [])
      .filter(
        (r) =>
          typeof r?.id === "string" &&
          r.id.startsWith("?") &&
          Array.isArray(r.errors) &&
          Array.isArray(r.notes),
      )
      .slice(-49) as PracticeAttempt[];
  } catch {
    return [];
  }
}
function paragraph(parent: HTMLElement, text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  parent.append(p);
  return p;
}

export function showReport(
  examiner: Examiner,
  meta: Meta,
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
    (meta.mode === "exam"
      ? "模拟考试"
      : meta.mode === "familiar"
        ? "道路熟悉"
        : "强化训练") +
    " · " +
    frames.at(-1)!.t.toFixed(1) +
    " s · 场景 " +
    meta.seed;
  el("headline").textContent =
    meta.mode === "exam" && !meta.completed
      ? "模拟考试未完成"
      : errors.length
        ? "复盘驾驶动作"
        : "本次驾驶复盘";
  el("headline").parentElement!.classList.toggle("error", errors.length > 0);
  el("reason").textContent =
    "练习错误 " + errors.length + " 项 · 无法评估 " + skips.length + " 项";
  el("advice").textContent =
    "观察记录仅表示按下了模拟按键。路况与配时为模拟，结果仅供练习。" +
    (meta.mode === "exam" ? "未核实的停止线和灯组不扣分。" : "");
  function entry(t: number, p: Point, message: string, detail: string) {
    const row = document.createElement("div");
    const button = document.createElement("button");
    button.textContent = t.toFixed(1) + " s · " + message;
    button.onclick = () => replay(t);
    const location = document.createElement("a");
    location.textContent = "地图 ↗";
    location.target = "_blank";
    location.rel = "noopener";
    location.href = "?map&x=" + p[0].toFixed(2) + "&z=" + p[1].toFixed(2);
    row.append(button, location);
    paragraph(row, detail);
    report.append(row);
  }
  for (const f of findings)
    entry(
      f.t,
      f.p,
      (f.kind === "skip" ? "未评估 · " : "") + f.message,
      (f.road || "道路 " + f.way) + " · " + f.basis,
    );
  for (const note of notes) {
    const sample = frames.find((f) => f.t >= note.t) ?? frames.at(-1)!;
    entry(note.t, sample.p, "观察与等待", note.message);
  }
  const attempt = { id: meta.id, errors: errors.map((e) => e.message), notes };
  if (meta.save && frames.at(-1)!.t > 0) {
    const attempts = [...savedAttempts(), attempt];
    try {
      localStorage.setItem(historyKey, JSON.stringify(attempts));
      if (meta.mode === "exam")
        localStorage.setItem(
          lastKey,
          JSON.stringify({
            meta,
            ruleVersion,
            findings,
            notes,
            seconds: frames.at(-1)!.t,
          }),
        );
    } catch {
      paragraph(report, "浏览器未能保存本次记录，仍可在此页面回放。");
    }
    for (const trend of trainingTrends(attempts).slice(0, 3)) {
      const row = paragraph(
        report,
        trend.topic +
          " · " +
          trend.attempts +
          " 次练习，触发 " +
          trend.triggers +
          " 次 · " +
          trend.trend +
          " ",
      );
      const retry = document.createElement("a");
      retry.href = trend.replayId;
      retry.textContent = "同场重练 →";
      row.append(retry);
    }
  }
  paragraph(
    report,
    "地图 " + meta.version.slice(0, 12) + " · 规则 " + ruleVersion,
  );
}
export function lastExam(parent: HTMLElement) {
  try {
    const saved = JSON.parse(localStorage.getItem(lastKey) ?? "null");
    if (!saved || !Array.isArray(saved.findings)) return;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "上次模拟考试 · " + saved.seconds.toFixed(1) + " s";
    details.append(summary);
    paragraph(
      details,
      "地图 " +
        saved.meta.version.slice(0, 12) +
        " · 场景 " +
        saved.meta.seed +
        (saved.meta.completed ? " · 已完成" : " · 未完成"),
    );
    for (const f of saved.findings)
      paragraph(
        details,
        f.t.toFixed(1) + " s · " + f.road + " · " + f.message + " · " + f.basis,
      );
    for (const note of saved.notes) paragraph(details, note.message);
    parent.append(details);
  } catch {
    /* An invalid saved result must not prevent a new session. */
  }
}
