import type { ControlGroup, ControlGroups, Facility } from "./controlGroups.ts";
import { distance, type Point } from "./roads.ts";
import { roadLayer } from "./roadVisibility.ts";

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

// Simulated, mutually exclusive approaches, not a reconstruction of municipal
// timing. All movements from one approach share one lamp until separate
// turn-head timing is supported in both the scene and the evaluator.
export function createSignalCycle(
  controls: Pick<ControlGroups, "groups" | "facilities">,
  seed: number,
  exercise?: { node?: number; road: { id: number }; yaw: number },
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
    const same = plan.slots.find((s) => s.groups[0]?.edge === g.edge);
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
  const plans = [...controllers.values()];
  for (const plan of plans) {
    plan.period = slotSeconds * plan.slots.length;
    plan.offset = offset(seed, plan.node, plan.period);
    // Give the chosen exercise approach its first green after eight seconds.
    // Move the entire controller together, including pedestrian phases.
    if (exercise) {
      const slot = plan.slots.findIndex((s) =>
        s.groups.some(
          (g) =>
            g.node === exercise.node &&
            g.road.id === exercise.road.id &&
            Math.cos(g.yaw - exercise.yaw) > 0.85,
        ),
      );
      if (slot >= 0)
        plan.offset = (slot * slotSeconds + plan.period - 7) % plan.period;
    }
    plan.slots.forEach((slot, index) => {
      function state(seconds: number): Phase {
        if (!Number.isFinite(seconds)) return 0;
        const t = seconds + plan.offset;
        const local =
          t - Math.floor(t / plan.period) * plan.period - index * slotSeconds;
        if (local < 0 || local >= 13) return 0;
        if (local >= 1 && local < 10) return 2;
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
  function forControl(
    node: number | undefined,
    way: number,
    yaw: number,
    seconds: number,
    lane?: number,
  ): Phase {
    if (node === undefined) return 0;
    const matches = byNode
      .get(node)
      ?.filter(
        (g) =>
          g.road.id === way &&
          Math.cos(g.yaw - yaw) > 0.85 &&
          (lane === undefined || g.lanes.includes(lane)),
      );
    if (!matches?.length || matches.some((g) => g.edge !== matches[0]!.edge))
      return 0;
    return phase(matches[0]!, seconds);
  }
  return {
    plans,
    phase,
    forControl,
    verified: (group: ControlGroup) => motor.has(group) && group.scorable,
    crossing: (
      facility: Facility,
      mode: CrossingMode,
      seconds: number,
    ): Phase => crossings.get(facility)?.get(mode)?.(seconds) ?? 0,
  };
}
export type SignalCycle = ReturnType<typeof createSignalCycle>;
