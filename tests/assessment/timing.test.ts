import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeTiming,
  trainingTrends,
  type TimingFrame,
} from "#core/algorithms/assessment/timing.ts";

function waiting(
  t: number,
  extra: Partial<NonNullable<TimingFrame["context"]>> = {},
): TimingFrame {
  return {
    t,
    p: [0, 0],
    speed: 0,
    view: "leftMirror",
    indicator: 1,
    context: {
      node: 1,
      distance: 7,
      known: true,
      conflict: false,
      blocked: false,
      clearSeconds: t,
      ...extra,
    },
  };
}
test("a long stop or an empty lane cannot establish a safe opportunity", () => {
  const waits = Array.from({ length: 120 }, (_, i) => waiting(i));
  assert.deepEqual(
    analyzeTiming(waits).map((n) => n.kind),
    ["review"],
  );
  for (const reason of [
    { visibility: "blocked" } as const,
    { conflict: true },
    { blocked: true },
    { priority: "wait" } as const,
  ]) {
    assert.deepEqual(
      analyzeTiming([waiting(1, reason), waiting(2, reason)]).map(
        (n) => n.kind,
      ),
      ["caution"],
    );
  }
});
test("only consecutive, independently evidenced and completed gaps generate a review", () => {
  const gap = { visibility: "clear", priority: "go", safeGap: true } as const;
  const closing = { ...gap, conflict: true, safeGap: false, clearSeconds: 0 };
  const samples = [
    waiting(1, gap),
    waiting(2, gap),
    waiting(3, closing),
    waiting(4, gap),
    waiting(5, closing),
  ];
  const missed = (frames: TimingFrame[]) =>
    analyzeTiming(frames).filter((n) => n.kind === "missed-gap");
  assert.equal(missed(samples).length, 1);
  assert.equal(missed(samples.slice(0, -1)).length, 0);
  assert.equal(missed(samples.map((f) => ({ ...f, view: "chase" }))).length, 0);
  assert.equal(
    missed(
      samples.map((f) => ({
        ...f,
        context: { ...f.context!, priority: undefined },
      })),
    ).length,
    0,
  );
  const moved = [...samples];
  moved[3] = { ...moved[3]!, speed: 3 };
  assert.equal(missed(moved).length, 0);
  const next = [...samples];
  next[3] = waiting(4, { ...gap, node: 2 });
  assert.equal(missed(next).length, 0);
});
test("late observation is reported as an action, with no penalty for cautious waiting", () => {
  const start: TimingFrame = {
    ...waiting(0, { distance: 15 }),
    speed: 6,
    view: "chase",
  };
  const glance: TimingFrame = {
    ...waiting(2, { distance: 5 }),
    speed: 4,
    view: "rightShoulder",
  };
  assert.equal(analyzeTiming([start, glance])[0]?.kind, "late-look");
  assert.deepEqual(analyzeTiming([glance]), []);
  assert.deepEqual(
    analyzeTiming([
      start,
      {
        ...glance,
        speed: 0,
        context: { ...glance.context!, known: true, visibility: "blocked" },
      },
    ]).map((n) => n.kind),
    ["caution"],
  );
});
test("compare equal practice windows and recommend the latest replay for a recurring topic", () => {
  const history = [
    { id: "a", errors: ["红灯越线"], notes: [] },
    { id: "b", errors: [], notes: analyzeTiming([waiting(1)]) },
    { id: "c", errors: ["转向灯错误"], notes: [] },
    { id: "d", errors: ["右转前未打转向灯", "左转前未打转向灯"], notes: [] },
  ];
  const [first, second] = trainingTrends(history);
  assert.equal(first?.topic, "转向灯");
  assert.equal(first?.triggers, 3);
  assert.equal(first?.attempts, 4);
  assert.equal(first?.replayId, "d");
  assert.match(first!.trend, /增加/);
  assert.match(second!.trend, /减少/);
  assert.deepEqual(trainingTrends([history[1]!]), []);
  assert.match(trainingTrends(history.slice(0, 1))[0]!.trend, /样本不足/);
});
