import { approachMap, pilots } from "../roads/approaches.ts";
import { buildControlGroups, type ControlGroups } from "../traffic/controlGroups.ts";
import { lanesFor, laneConnections } from "../roads/lanes.ts";
import { bearing } from "../roads/geometry.ts";
import type { MapData } from "../../data/roads.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import { createSignalCycle, type SignalCycle } from "../traffic/signalCycle.ts";
import { ruleVersion, priorityRule } from "../roads/roadRules.ts";
import type { Traffic } from "../../data/traffic.ts";

type Model = ReturnType<typeof approachMap>;
type Code =
  | "unreachable-exit"
  | "priority-conflict"
  | "wrong-approach"
  | "orphan-supplement"
  | "missing-release"
  | "conflicting-green"
  | "lane-mismatch"
  | "unresolved-routing"
  | "unresolved-control";
type Issue = { code: Code; way: number | null; evidence: string };

export function validateScenario(input: {
  way: number;
  signs: string[];
  temporaryLimit?: number;
  startsAt?: number;
  endsAt?: number;
}) {
  const issues: Code[] = [];
  const rights = input.signs.filter((code) =>
    ["205", "206", "301", "306"].includes(code),
  );
  if (
    rights.length &&
    priorityRule({ signs: rights, verified: true }).rule === "unknown"
  )
    issues.push("priority-conflict");
  if (input.signs[0]?.startsWith("10")) issues.push("orphan-supplement");
  // Only an authored temporary limit requires an explicit positive end
  // distance. Gaps in observed signs alone cannot establish a missing end.
  if (
    input.temporaryLimit !== undefined &&
    (!Number.isFinite(input.endsAt) || !(input.endsAt! > (input.startsAt ?? 0)))
  )
    issues.push("missing-release");
  return issues;
}

// Fixed targets prevent a changed topology from silently testing a new exit.
const pilotExits = [894539605, 240615971, 396955693, 308799832, 4051450];
export function replayPilots(model: Model) {
  return pilots.map((pilot, index) => {
    const { way, segment, reverse, at, title } = pilot;
    const target = pilotExits[index]!;
    const start = model.junctions.edge(way, segment, reverse);
    const junction = model.junctions.at(way, segment, reverse);
    const exit =
      junction &&
      model.branches(junction).find((b) => b.edge.road.id === target)?.edge;
    const route = new Set<DirectedEdge>();
    let edge = start;
    while (edge && exit && !route.has(edge)) {
      route.add(edge);
      if (edge === exit) break;
      const next = model.graph.successors(edge);
      if (next.includes(exit)) edge = exit;
      else if (edge.road.roundabout || edge === junction?.incoming)
        edge = next.find((e) => e.road.roundabout);
      else edge = next.length === 1 ? next[0] : undefined;
    }
    const replay = [...route].map((e) => ({
      way: e.road.id,
      segment: e.i,
      reverse: e.reverse,
    }));
    const wayIds = [...new Set([way, ...replay.map((e) => e.way)])];
    return {
      title,
      wayIds,
      replay,
      target,
      at,
      passed: !!exit && route.has(exit),
      map: "?map&pilot=" + index,
      drive:
        "?way=" +
        way +
        "&segment=" +
        segment +
        "&at=" +
        at +
        (reverse ? "&reverse=1" : ""),
    };
  });
}

// Every phase boundary in the current controller is an integer second.
// Movements on one approach share a slot. Distinct approaches and crossings
// within the same plan must never receive simultaneous release.
export function conflictingGreens(cycle: SignalCycle) {
  return cycle.plans.filter((plan) => {
    for (let second = 0; second < plan.period; second++) {
      const released = new Set<DirectedEdge | string>();
      for (const slot of plan.slots) {
        for (const group of slot.groups)
          if (cycle.phase(group, second) === 2) released.add(group.edge);
        if (
          slot.crossing &&
          slot.mode !== "motor" &&
          cycle.crossing(slot.crossing, slot.mode, second) === 2
        )
          released.add(slot.mode + slot.crossing.observation.id);
      }
      if (released.size > 1) return true;
    }
    return false;
  });
}

export function validateCity(
  city: MapData,
  traffic: Traffic,
  version: string,
  model = approachMap(city, traffic),
  controls: ControlGroups = buildControlGroups(model, traffic),
  cycle = createSignalCycle(controls, 0),
) {
  const routes = replayPilots(model);
  const issues: Issue[] = [];
  const report = (code: Code, way: number | null, evidence: string) =>
    issues.push({ code, way, evidence });
  for (const p of routes)
    if (!p.passed) report("unreachable-exit", p.wayIds[0]!, String(p.target));
  const { junctions, graph } = model;
  const ways = new Set(graph.edges.map((e) => e.road.id));
  const byId = new Map(traffic.signs.map((s) => [s.id, s]));
  const priorities = new Map<string, string[]>();
  for (const road of city.roads) {
    for (const reverse of [false, true]) {
      const arrows = reverse ? road.back : road.turn;
      if (arrows && arrows.length !== lanesFor(road, reverse).length)
        report("lane-mismatch", road.id, reverse ? "backward" : "forward");
    }
    for (const c of road.controls ?? []) {
      if (!c.stop && !c.yield) continue;
      const key = [road.id, c.node, +c.reverse].join(":");
      const codes = priorities.get(key) ?? [];
      if (c.stop) codes.push("206");
      if (c.yield) codes.push("205");
      priorities.set(key, codes);
    }
  }
  for (const r of graph.unsupported)
    for (const id of r.kind === "way" ? [r.id] : (r.wayIds ?? []))
      report("unresolved-routing", id, r.kind + " " + r.id + " " + r.reason);
  for (const ring of junctions.rings)
    if (!ring.closed)
      for (const id of ring.ways)
        report("unreachable-exit", id, "unresolved ring");
  for (const s of traffic.signs) {
    const { match: m, candidateWay: way } = s;
    const parent = m?.supplementOf && byId.get(m.supplementOf);
    if (
      (s.value.startsWith("complementary--") || m?.supplementOf) &&
      (!parent ||
        parent === s ||
        parent.candidateWay !== way ||
        parent.value.startsWith("complementary--"))
    )
      report("orphan-supplement", way, s.id);
    if (s.stack?.length)
      for (const issue of validateScenario({ way: way ?? 0, signs: s.stack }))
        report(issue, way, s.id);
    if (way === null || !m || m.segment === null || m.reverse === null)
      continue;
    const edge = junctions.edge(way, m.segment, m.reverse);
    const heading =
      edge &&
      bearing(
        edge.road.points[edge.i + Number(edge.reverse)]!,
        edge.road.points[edge.i + Number(!edge.reverse)]!,
      );
    if (
      !edge ||
      heading === undefined ||
      (s.heading !== null &&
        Math.cos((s.heading * Math.PI) / 180 - heading) < 0.65)
    )
      report("wrong-approach", way, s.id);
    else if (m.lanes?.some((i) => !lanesFor(edge.road, edge.reverse)[i]))
      report("lane-mismatch", way, s.id);
    for (const c of m.controls)
      if (c.reason === "heading")
        report("wrong-approach", way, s.id + " vs " + c.node);
  }
  for (const [key, signs] of priorities) {
    const way = Number(key.split(":")[0]);
    for (const issue of validateScenario({ way, signs }))
      report(issue, way, key);
  }
  for (const group of controls.groups) {
    const way = group.road.id;
    if (!group.scorable)
      report("unresolved-control", way, group.id + " " + group.reason);
    if (!group.exits.length) report("unreachable-exit", way, group.id);
    const j = junctions.at(way, group.edge.i, group.reverse);
    for (const exit of group.exits) {
      if (
        !j?.exits.includes(exit) ||
        !laneConnections(junctions, j.incoming, exit).length
      )
        report("unreachable-exit", way, group.id + " to " + exit.road.id);
    }
    for (const head of group.heads)
      if (
        head.heading !== undefined &&
        Math.cos((head.heading * Math.PI) / 180 - group.yaw) < 0.85
      )
        report("wrong-approach", way, group.id);
  }
  for (const f of controls.facilities)
    if (f.reason)
      for (const edge of f.directions)
        report(
          "unresolved-control",
          edge.road.id,
          f.observation.id + " " + f.reason,
        );

  for (const plan of conflictingGreens(cycle)) {
    const affected = new Set(
      plan.slots.flatMap((s) => s.groups.map((g) => g.road.id)),
    );
    for (const id of affected)
      report("conflicting-green", id, String(plan.node));
  }
  const quarantine = new Set(
    issues.flatMap((i) => (i.way === null ? [] : [i.way])),
  );
  const quarantinedWays = [...quarantine].sort((a, b) => a - b);
  const counts: Partial<Record<Code, number>> = {};
  for (const i of issues) counts[i.code] = (counts[i.code] ?? 0) + 1;
  return {
    version,
    ruleVersion,
    counts,
    issues,
    quarantinedWays,
    eligibleWays: [...ways].filter((id) => !quarantine.has(id)),
    pilots: routes.map((p) => ({
      ...p,
      unresolved: issues.filter(
        (i) => i.way !== null && p.wayIds.includes(i.way),
      ),
    })),
  };
}

export type ValidationReport = ReturnType<typeof validateCity>;
export function isExamEligible(report: ValidationReport, wayIds: number[]) {
  return (
    wayIds.length > 0 && wayIds.every((id) => report.eligibleWays.includes(id))
  );
}
