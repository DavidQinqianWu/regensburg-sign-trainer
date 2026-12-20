import type { Road } from "../../data/roads.ts";

export const ruleVersion = "de-2026-12-19.1";

type PriorityContext = {
  verified: boolean;
  signal?: "red" | "red-yellow" | "yellow" | "green" | "off" | "unknown";
  entrance?:
    | "ordinary"
    | "driveway"
    | "lowered-kerb"
    | "field"
    | "traffic-calmed"
    | "motorway-entry";
  signs?: string[];
};

// Each call describes one approach and movement. A green release still
// requires the driver to observe turning and pedestrian conflicts separately.
export function priorityRule({
  verified,
  signal,
  entrance,
  signs,
}: PriorityContext) {
  const result = <T extends string>(rule: T, basis: string) => ({
    rule,
    basis,
    gradable: verified && rule !== "unknown" && rule !== "yellow",
  });
  if (!verified || signal === "unknown")
    return result("unknown", "来向、控制或证据未核实");
  if (signal && signal !== "off")
    return result(
      signal === "red-yellow" ? "red" : signal,
      "StVO §37 · 当前通行方向信号",
    );
  if (entrance === "motorway-entry")
    return result("yield", "StVO §18(3) · 汇入时主线优先");
  if (entrance === "field")
    return result("yield", "StVO §8(1) · 田间或林间道路驶入");
  if (entrance && entrance !== "ordinary")
    return result("entry-caution", "StVO §10 · 排除对其他道路使用者的危险");
  const codes = new Set(signs);
  const priority = ["205", "206", "301", "306"].filter((c) => codes.has(c));
  if (priority.length > 1 || (codes.has("215") && !codes.has("205")))
    return result("unknown", "路权标志有冲突或组合不完整");
  if (codes.has("215")) return result("ring-yield", "StVO §8(1a) · 205 + 215");
  if (codes.has("206")) return result("stop", "StVO Anlage 2 · 206");
  if (codes.has("205")) return result("yield", "StVO Anlage 2 · 205");
  if (priority.length)
    return result("priority", "StVO Anlage 3 · " + priority[0]);
  // An explicitly empty, verified set is distinct from an absent inventory.
  if (entrance === "ordinary" && signs?.length === 0)
    return result("right-before-left", "StVO §8(1) · 普通无优先标志路口");
  return result("unknown", "路口类型或路权依据不足");
}

type Conditions = {
  wet?: boolean;
  weekday?: number;
  minute?: number;
  verified?: boolean;
};
const speed = (value: string | undefined) =>
  value && /^[1-9]\d{0,2}$/.test(value) ? Number(value) : null;

// Support the time windows seen in the local snapshot, using local time.
// More complex OSM conditional expressions stay unresolved.
function applies(condition: string, c: Conditions) {
  if (condition === "wet") return c.wet;
  const m =
    /^(Mo-Fr )?([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/.exec(
      condition,
    );
  if (
    !m ||
    c.minute === undefined ||
    !Number.isInteger(c.minute) ||
    c.minute < 0 ||
    c.minute >= 1440
  )
    return;
  const start = Number(m[2]) * 60 + Number(m[3]),
    end = Number(m[4]) * 60 + Number(m[5]);
  if (start === end) return;
  const early = start > end && c.minute < end;
  if (m[1]) {
    if (
      !c.weekday ||
      !Number.isInteger(c.weekday) ||
      c.weekday < 1 ||
      c.weekday > 7
    )
      return;
    const day = early ? (c.weekday === 1 ? 7 : c.weekday - 1) : c.weekday;
    if (day > 5) return false;
  }
  return start < end
    ? c.minute >= start && c.minute < end
    : c.minute >= start || early;
}

export function roadLimit(road: Road, reverse = false, c: Conditions = {}) {
  const tags = road.rules ?? {};
  const suffix = reverse !== (tags.oneway === "-1") ? "backward" : "forward";
  const key = "maxspeed:" + suffix;
  const condition = tags[key + ":conditional"] ?? tags["maxspeed:conditional"];
  const answer = (limit: number | null, basis: string) => ({
    limit,
    basis,
    gradable: limit !== null && c.verified === true,
  });
  if (condition) {
    const m = /^(\d+)\s*@\s*(?:\(([^()]+)\)|([^()]+))$/.exec(condition);
    const active = m ? applies((m[2] ?? m[3]!).trim(), c) : undefined;
    if (active === undefined) return answer(null, "条件待核实 · " + condition);
    if (active)
      return answer(speed(m![1]), "maxspeed:conditional · " + condition);
  }
  if (tags[key] !== undefined) return answer(speed(tags[key]), key);
  if (tags.maxspeed !== undefined)
    return answer(speed(tags.maxspeed), "maxspeed");
  const zone = /^DE:?(?:zone)?(20|30)$/.exec(
    tags["zone:maxspeed"] ?? tags["maxspeed:type"] ?? "",
  );
  if (zone) return answer(Number(zone[1]), "zone:maxspeed");
  return answer(null, "无可用数字限速");
}

// Ordered, already direction/lane-filtered signs on one route. Replaying a
// release restores only an independently active zone, never a guessed limit.
type SpeedEvent = {
  at: number;
  code: string;
  verified: boolean;
  wetOnly?: boolean;
  until?: number;
};
export function signedLimit(
  events: SpeedEvent[],
  metres: number,
  c: Conditions = {},
) {
  let zone: number | null = null,
    segment: SpeedEvent | undefined;
  const unresolved = {
    limit: null,
    basis: "限速标志或条件待核实",
    gradable: false,
  };
  for (const event of events) {
    if (event.at > metres) break;
    if (!event.verified || (event.wetOnly && c.wet === undefined))
      return unresolved;
    if (event.wetOnly && !c.wet) continue;
    const code = event.code;
    if (code === "274.1" || code === "274.1-20") {
      zone = code === "274.1" ? 30 : 20;
      segment = undefined;
    } else if (code === "274.2" || code === "274.2-20") {
      zone = null;
      segment = undefined;
    } else if (code === "282" || code === "278" || code.startsWith("278-")) {
      if (code.startsWith("278-") && segment?.code.slice(4) !== code.slice(4))
        return unresolved;
      segment = undefined;
    } else if (code.startsWith("274-")) {
      if (
        !speed(code.slice(4)) ||
        (event.until !== undefined && !(event.until > event.at))
      )
        return unresolved;
      segment = event;
    } else return unresolved;
  }
  if (segment?.until !== undefined && metres >= segment.until)
    segment = undefined;
  const limit = segment ? speed(segment.code.slice(4)) : zone;
  return {
    limit,
    basis:
      "StVO Anlage 2 · " +
      (segment?.code ?? (zone ? "274.1" : "限制已结束或未知")),
    gradable: limit !== null,
  };
}
