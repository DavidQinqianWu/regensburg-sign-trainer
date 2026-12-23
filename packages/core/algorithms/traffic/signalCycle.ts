import type { ControlGroup, ControlGroups, Facility } from "./controlGroups.ts";
import { distance } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";
import { roadLayer } from "../roads/roadVisibility.ts";

export type Phase = 0 | 1 | 2 | 3; // red, yellow, green, red + yellow
type CrossingMode = "pedestrian" | "bicycle";
export type SignalSlot = {
  mode: "motor" | CrossingMode;
  groups: ControlGroup[];
  crossing?: Facility;
};
export type SignalPlan = {
  node: number;
  slots: SignalSlot[];
  period: number;
  offset: number;
};
export const slotSeconds = 16;
type Signal = { node?: number; road: { id: number }; yaw: number };
type Exercise = Signal & { exit?: Signal; rotation?: "equal" };

function matches(g: ControlGroup, signal: Signal) {
  return (
    g.node === signal.node &&
    g.road.id === signal.road.id &&
    Math.cos(g.yaw - signal.yaw) > 0.85
  );
}

// Only the guided exercise's controller gets a priority sequence. Keep
// each full slot (including yellow and all-red) and rotate the remaining
// vehicle and crossing slots one at a time between runs of the route.
function schedule(slots: SignalSlot[], exercise?: Exercise) {
  if (!exercise) return;
  const entries = slots.filter((s) =>
    s.groups.some((g) => matches(g, exercise)),
  );
  const entry =
    entries.find((s) => s.groups.some((g) => g.movement === "straight")) ??
    entries[0];
  if (!entry) return;
  const exit = exercise.exit;
  const next =
    exit &&
    slots.find((s) => s !== entry && s.groups.some((g) => matches(g, exit)));
  const route = next ? [entry, next] : [entry];
  const others = slots.filter((s) => !route.includes(s));
  if (exercise.rotation === "equal") return [...route, ...others];
  return others.length ? others.flatMap((s) => [...route, s]) : route;
}

// A deterministic offset, independent of group traversal and browser frame rate.
function offset(seed: number, node: number, period: number) {
  let n = Math.imul((seed | 0) ^ (node | 0), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) % period;
}

// Adjacent nodes can form one divided intersection. Joining their plans is
// conservative: approaches will wait longer but cannot release together.
function controllerNodes(groups: ControlGroup[]) {
  const anchors = new Map<number, { point: Point; layer: number }>();
  const parents = new Map<number, number>();
  function root(n: number) {
    while (parents.has(n)) n = parents.get(n)!;
    return n;
  }
  function join(a: number, b: number) {
    const x = root(a),
      y = root(b);
    if (x !== y) parents.set(Math.max(x, y), Math.min(x, y));
  }
  for (const g of groups) {
    const exit = g.exits[0];
    const center = exit?.road.points[exit.i + Number(exit.reverse)];
    if (g.junction !== undefined && center && distance(center, g.point) < 65) {
      join(g.node, g.junction);
      anchors.set(g.junction, { point: center, layer: roadLayer(g.road) });
    }
    anchors.set(g.node, { point: g.point, layer: roadLayer(g.road) });
  }
  for (const [a, first] of anchors)
    for (const [b, second] of anchors) {
      if (
        b <= a ||
        first.layer !== second.layer ||
        Math.abs(first.point[0] - second.point[0]) > 28
      )
        continue;
      if (distance(first.point, second.point) < 28) join(a, b);
    }
  return root;
}

// Simulated and mutually exclusive. Keep mapped approaches together unless
// the practice course explicitly defines separate signals for their lanes.
export function createSignalCycle(
  controls: Pick<ControlGroups, "groups" | "facilities">,
  seed: number,
  exercise?: Exercise,
  // Real junctions have many approaches. Let parallel lanes heading the same
  // way share a slot, and all crossings another, for a cycle of normal length.
  compact = false,
) {
  const root = controllerNodes(controls.groups);
  const controllers = new Map<number, SignalPlan>();
  const byNode = new Map<number, ControlGroup[]>();
  const motor = new Map<ControlGroup, (time: number) => Phase>();
  const crossings = new Map<
    Facility,
    Map<CrossingMode, (time: number) => Phase>
  >();
  const groups = [...controls.groups].sort((a, b) =>
    a.id.localeCompare(b.id, "en"),
  );
  for (const g of groups) {
    const node = root(g.node);
    if (!controllers.has(node))
      controllers.set(node, { node, slots: [], period: 0, offset: 0 });
    const plan = controllers.get(node)!;
    if (!byNode.has(g.node)) byNode.set(g.node, []);
    byNode.get(g.node)!.push(g);
    const same =
      !g.separatePhase &&
      plan.slots.find(
        (s) =>
          s.groups[0]?.edge === g.edge ||
          (compact && Math.cos(s.groups[0]!.yaw - g.yaw) > 0.8),
      );
    if (same) same.groups.push(g);
    else plan.slots.push({ mode: "motor", groups: [g] });
  }
  for (const f of controls.facilities) {
    if (f.kind !== "crossing" || f.reason) continue;
    const modes = new Set<CrossingMode>();
    if (f.observation.crossing === "traffic_signals") modes.add("pedestrian");
    for (const h of f.heads)
      if (h.mode === "pedestrian" || h.mode === "bicycle") modes.add(h.mode);
    if (!modes.size) continue;
    const nearby = new Set(
      groups
        .filter(
          (g) =>
            distance(g.point, f.point) < 25 &&
            f.directions.some((e) => roadLayer(e.road) === roadLayer(g.road)),
        )
        .map((g) => root(g.node)),
    );
    if (nearby.size !== 1) continue;
    const plan = controllers.get([...nearby][0]!)!;
    crossings.set(f, new Map());
    for (const mode of modes)
      plan.slots.push({ mode, crossing: f, groups: [] });
  }
  // Two opposing streams that can only drive on, as at a lone pedestrian
  // signal, never conflict.
  if (compact)
    for (const plan of controllers.values()) {
      const motors = plan.slots.filter((s) => s.mode === "motor");
      const all = motors.flatMap((s) => s.groups);
      if (motors.length !== 2 || all.some((g) => g.exits.length > 1)) continue;
      if (Math.cos(motors[0]!.groups[0]!.yaw - motors[1]!.groups[0]!.yaw) > -0.8) continue;
      motors[0]!.groups.push(...motors[1]!.groups);
      plan.slots.splice(plan.slots.indexOf(motors[1]!), 1);
    }
  const plans = [...controllers.values()];
  for (const plan of plans) {
    const priority = schedule(plan.slots, exercise);
    const walk = plan.slots.find((s) => s.mode !== "motor");
    const order =
      priority ??
      (compact
        ? plan.slots.filter((s) => s.mode === "motor" || s === walk)
        : plan.slots);
    // The compact practice intersection rotates every signal group evenly.
    // Keep red-yellow, yellow and clearance time, shorten only green.
    const duration =
      priority && exercise?.rotation === "equal" ? 12 : slotSeconds;
    plan.period = duration * order.length;
    // At t=7 the exercise entry shows red + yellow, at t=8 green.
    plan.offset = priority
      ? plan.period - 7
      : offset(seed, plan.node, plan.period);
    plan.slots.forEach((slot) => {
      function state(seconds: number): Phase {
        if (!Number.isFinite(seconds)) return 0;
        const t = seconds + plan.offset;
        const elapsed = t - Math.floor(t / plan.period) * plan.period;
        const turn = compact && slot.mode !== "motor" ? walk : slot;
        if (order[Math.floor(elapsed / duration)] !== turn) return 0;
        const local = elapsed % duration;
        if (local >= duration - 3) return 0;
        if (local >= 1 && local < duration - 6) return 2;
        if (slot.mode !== "motor") return 0;
        return local < 1 ? 3 : 1;
      }
      if (slot.crossing && slot.mode !== "motor")
        crossings.get(slot.crossing)!.set(slot.mode, state);
      for (const group of slot.groups) motor.set(group, state);
    });
  }
  const phase = (group: ControlGroup, seconds: number): Phase =>
    motor.get(group)?.(seconds) ?? 0;
  function clockFor(
    node: number | undefined,
    way: number,
    yaw: number,
    lane?: number,
  ) {
    if (node === undefined) return;
    const matches = byNode
      .get(node)
      ?.filter(
        (g) =>
          g.road.id === way &&
          Math.cos(g.yaw - yaw) > 0.85 &&
          (lane === undefined || g.lanes.includes(lane)),
      );
    if (
      !matches?.length ||
      matches.some(
        (g) =>
          g.edge !== matches[0]!.edge ||
          motor.get(g) !== motor.get(matches[0]!),
      )
    )
      return;
    return motor.get(matches[0]!);
  }
  function forControl(
    node: number | undefined,
    way: number,
    yaw: number,
    seconds: number,
    lane?: number,
  ): Phase {
    return clockFor(node, way, yaw, lane)?.(seconds) ?? 0;
  }
  return {
    plans,
    phase,
    forControl,
    clockFor,
    verified: (group: ControlGroup) => motor.has(group) && group.scorable,
    crossing: (
      facility: Facility,
      mode: CrossingMode,
      seconds: number,
    ): Phase => crossings.get(facility)?.get(mode)?.(seconds) ?? 0,
  };
}
export type SignalCycle = ReturnType<typeof createSignalCycle>;

// For the lesson HUD only. Use the same clock as the bulbs, including
// red + yellow. Unmatched approaches never get a fictitious countdown.
export function signalStatus(
  cycle: SignalCycle,
  signal: Signal,
  seconds: number,
  lane?: number,
) {
  const clock = cycle.clockFor(signal.node, signal.road.id, signal.yaw, lane);
  if (!clock || !Number.isFinite(seconds)) return;
  const phase = clock(seconds);
  const period =
    cycle.plans.find((plan) =>
      plan.slots.some((s) => s.groups.some((g) => matches(g, signal))),
    )?.period ?? 0;
  for (let remaining = 1; remaining <= period; remaining++) {
    if (clock(Math.floor(seconds) + remaining) !== phase)
      return { phase, remaining };
  }
  return { phase, remaining: undefined };
}
