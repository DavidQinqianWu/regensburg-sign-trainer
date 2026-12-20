import { distance } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";

export type TimingFrame = {
  t: number;
  p: Point;
  speed: number;
  view:
    | "chase"
    | "rear"
    | "leftMirror"
    | "rightMirror"
    | "leftShoulder"
    | "rightShoulder";
  indicator: number;
  context?: {
    node?: number;
    distance: number;
    known: boolean;
    conflict: boolean;
    blocked: boolean;
    clearSeconds: number;
    // These require independent scenario evidence. Neither an empty lane nor
    // a long pause establishes visibility, right of way or a safe gap.
    visibility?: "clear" | "blocked";
    priority?: "go" | "wait";
    safeGap?: boolean;
  };
};
export type TimingNote = {
  t: number;
  kind: "caution" | "review" | "late-look" | "missed-gap";
  message: string;
  node?: number;
};

// Advice only. Analyze one approach at a time and never turn a wait into a
// driving fault. Key presses record simulated actions, not the driver's gaze.
export function analyzeTiming(frames: readonly TimingFrame[]): TimingNote[] {
  const notes: TimingNote[] = [];
  let previous: TimingFrame | undefined;
  let observed = false,
    approached = false,
    lookedDuringWait = false,
    opportunity = false;
  let missed = 0;
  const seen = new Set<TimingNote["kind"]>();
  for (const f of frames) {
    const c = f.context;
    if (!c || !(c.distance >= 0 && c.distance <= 35) || f.speed < 0) {
      previous = undefined;
      continue;
    }
    if (
      !previous ||
      c.node !== previous.context?.node ||
      f.t < previous.t ||
      f.t - previous.t > 2 ||
      distance(previous.p, f.p) > 10 + Math.abs(f.speed) * (f.t - previous.t)
    ) {
      observed = approached = lookedDuringWait = opportunity = false;
      missed = 0;
      seen.clear();
    }
    previous = f;
    function note(kind: TimingNote["kind"], message: string) {
      if (seen.has(kind)) return;
      seen.add(kind);
      notes.push({ t: f.t, kind, message, node: c?.node });
    }
    const cautious =
      c.visibility === "blocked" ||
      c.conflict ||
      c.blocked ||
      c.priority === "wait";
    const looking = f.view !== "chase";
    if (c.distance >= 15 && c.known && !cautious) approached = true;
    if (looking && !observed) {
      if (approached && c.known && !cautious && c.distance < 6 && f.speed > 1) {
        note(
          "late-look",
          "接近路口时才首次切换视角。回放检查能否更早观察，视角记录无法证明实际视线。",
        );
      }
      observed = true;
    }
    if (f.speed > 0.2 || c.distance > 15) {
      missed = 0;
      lookedDuringWait = opportunity = false;
      continue;
    }
    if (cautious) {
      const cause =
        c.visibility === "blocked"
          ? "视野受阻"
          : c.blocked
            ? "通行路径被占用"
            : c.conflict
              ? "其他交通参与者接近"
              : "需要让行";
      note("caution", cause + "，等待有依据。确认安全后再行动。");
    }
    if (
      !c.known ||
      !c.node ||
      !c.visibility ||
      !c.priority ||
      c.safeGap === undefined
    ) {
      if (!cautious)
        note(
          "review",
          "缺少视野、路权或通行间隙证据。可回看观察顺序，不据等待时长判断迟疑。",
        );
      opportunity = lookedDuringWait = false;
      continue;
    }
    if (c.conflict || c.blocked) {
      // Count only completed gaps separated by actual conflicting traffic.
      if (opportunity && ++missed >= 2)
        note(
          "missed-gap",
          "模拟场景记录了多次可通行间隙。回放比较观察和起步时机，仍需以安全为先。",
        );
      opportunity = lookedDuringWait = false;
      continue;
    }
    if (cautious) {
      opportunity = lookedDuringWait = false;
      continue;
    }
    lookedDuringWait ||= looking;
    if (lookedDuringWait && c.safeGap && c.clearSeconds > 0) opportunity = true;
  }
  return notes;
}

export type PracticeAttempt = {
  id: string;
  errors: readonly string[];
  notes: readonly TimingNote[];
};
export type Trend = {
  topic: string;
  attempts: number;
  triggers: number;
  trend: string;
  replayId: string;
};

function topicFor(error: string) {
  if (/灯号|红灯|信号灯|黄灯/.test(error)) return "信号灯判断";
  if (/转向灯|打灯|方向灯/.test(error)) return "转向灯";
  if (/观察|后视镜|过肩|盲区/.test(error)) return "观察时机";
  if (/让行|优先车辆|优先权|路权/.test(error)) return "路权判断";
  if (/STOP|停稳/.test(error)) return "停车让行";
  if (/车道|变道/.test(error)) return "车道选择";
  if (/超速|限速/.test(error)) return "速度控制";
  if (/制动|碰撞|刹车/.test(error)) return "危险反应";
  return "路线与驾驶操作";
}

// Compare equally sized windows across the supplied practice history, oldest
// first. Trigger count is an event count, not the number of failed attempts.
export function trainingTrends(history: readonly PracticeAttempt[]): Trend[] {
  const counts = new Map<
    string,
    { triggers: number; early: number; recent: number; replayId: string }
  >();
  const n = history.length;
  const window = Math.min(5, Math.floor(n / 2));
  history.forEach(({ id, errors, notes }, index) => {
    const topics: string[] = errors.map(topicFor);
    for (const note of notes) {
      if (note.kind === "late-look") topics.push("观察时机");
      if (note.kind === "missed-gap") topics.push("通行时机");
    }
    for (const topic of topics) {
      const row = counts.get(topic) ?? {
        triggers: 0,
        early: 0,
        recent: 0,
        replayId: id,
      };
      row.triggers++;
      row.replayId = id;
      if (index >= n - window) row.recent++;
      else if (index >= n - 2 * window) row.early++;
      counts.set(topic, row);
    }
  });
  return [...counts]
    .sort((a, b) => b[1].recent - a[1].recent || b[1].triggers - a[1].triggers)
    .map(([topic, { triggers, early, recent, replayId }]) => ({
      topic,
      attempts: n,
      triggers,
      replayId,
      trend: !window
        ? "样本不足"
        : (recent > early ? "增加" : recent < early ? "减少" : "持平") +
          "（每 " +
          window +
          " 次练习 " +
          early +
          " → " +
          recent +
          "）",
    }));
}
