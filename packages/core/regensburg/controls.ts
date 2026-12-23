import { distance, delta } from "../algorithms/roads/geometry.ts";
import { roadWidth } from "../algorithms/roads/lanes.ts";
import type { ControlSource, Road } from "../data/roads.ts";
import {
  arrives,
  collectArms,
  insertPoints,
  leaves,
  roadRank,
  type Arm,
  type Insertion,
} from "./roads.ts";

export type Priority = "main" | "yield" | "stop" | "signal" | "equal";
export type Approach = {
  arm: Arm;
  rule: Priority;
  source: ControlSource;
  implicit?: boolean;
  control?: number; // Node of the stop or give-way line.
};
type Kind = "stop" | "yield" | "signal";
type Control = NonNullable<Road["controls"]>[number];
const kindOf = (c: Control): Kind => (c.stop ? "stop" : c.yield ? "yield" : "signal");

const degree = (arms: Arm[]) =>
  new Set(arms.map((a) => a.road.nodeIds![a.index + a.step])).size;

// Step away from a junction, through nodes that only join two ways.
function* walk(arms: Map<number, Arm[]>, start: Arm) {
  let arm: Arm | undefined = start,
    from = 0;
  for (let i = 0; arm && i < 60; i++) {
    const a = arm.road.points[arm.index]!,
      b = arm.road.points[arm.index + arm.step]!;
    const length = distance(a, b);
    const node: number = arm.road.nodeIds![arm.index + arm.step]!;
    const here: Arm[] = arms.get(node)!;
    const junction = degree(here) > 2;
    yield { arm, from, length, node, junction };
    if (junction) return;
    from += length;
    const back: number = arm.road.nodeIds![arm.index]!;
    arm = here.find((n) => n.road.nodeIds![n.index + n.step] !== back);
  }
}

// Clear the crossing carriageway, measured along the arm's centre line.
function setback(arm: Arm, others: Arm[]) {
  const own = roadWidth(arm.road) / 2;
  let far = 0;
  for (const other of others) {
    if (other === arm) continue;
    const angle = Math.abs(delta(other.yaw, arm.yaw));
    if (angle > 2.6) continue;
    const sin = Math.max(0.35, Math.sin(angle));
    const half = roadWidth(other.road) / 2;
    far = Math.max(far, half / sin + (angle < Math.PI / 2 ? own / Math.tan(Math.max(0.5, angle)) : 0));
  }
  return Math.min(16, far + 1.1);
}

// OSM marks a traffic light or a give-way sign as one node, sometimes on the
// junction itself. Move each one to the line where a driver has to wait, and
// work out who has priority on every arm of every junction.
export function placeControls(
  roads: Road[],
  observed: Map<string, { kind: "yield" | "stop" | "main" }>,
) {
  let arms = collectArms(roads);
  const original = new Map<number, { road: Road; control: Control }[]>();
  for (const road of roads)
    for (const control of road.controls ?? []) {
      if (!original.has(control.node!)) original.set(control.node!, []);
      original.get(control.node!)!.push({ road, control });
    }
  const insertions = new Map<Road, Insertion[]>();
  const placed: { road: Road; node: number; reverse: boolean; kind: Kind; approach: Approach }[] = [];
  const approaches: Approach[] = [];
  const handled = new Set<Control>();
  let fresh = -1;

  for (const [node, here] of arms) {
    if (degree(here) < 3) continue;
    const ring = here.some((a) => a.road.roundabout);
    const incoming = here.filter(arrives);
    const found = new Map<Arm, { kind: Kind | "main"; source: ControlSource; at?: number; node?: number }>();
    for (const arm of incoming) {
      const set = back(arm, here);
      for (const part of walk(arms, arm)) {
        if (part.from > 55) break;
        const at = part.from + part.length;
        // Travelling towards the junction runs against the arm.
        const reverse = part.arm.step === 1;
        const id = part.arm.road.id + ":" + +reverse;
        for (const { road, control } of original.get(part.node) ?? []) {
          if (part.junction || road !== part.arm.road || control.reverse !== reverse) continue;
          if (at > (kindOf(control) === "signal" ? 55 : 40)) continue;
          handled.add(control);
          found.set(arm, {
            kind: kindOf(control),
            source: "osm",
            ...(at >= set - 1 && { at, node: part.node }),
          });
        }
        const photo = observed.get(id + ":" + node);
        if (photo && !found.has(arm)) found.set(arm, { ...photo, source: "photo" });
      }
      for (const { road, control } of original.get(node) ?? []) {
        if (road !== arm.road) continue;
        handled.add(control);
        if (kindOf(control) === "signal" || control.reverse === (arm.step === 1)) {
          // A short link between two nodes of one large junction has no
          // lights of its own.
          const last = [...walk(arms, arm)].at(-1)!;
          if (kindOf(control) === "signal" && last.junction && last.from + last.length < 24) continue;
          found.set(arm, { kind: kindOf(control), source: "osm" });
        }
      }
    }

    // Rank the arms for anything the map and the photos leave open.
    const top = Math.max(...here.map((a) => roadRank(a.road)));
    const main = here.filter((a) => roadRank(a.road) === top);
    const mainArms = degree(main);
    // On a big road a photographed yield sign next to a merging ramp or a side
    // street belongs to that one, not to the traffic going straight on.
    const link = (a: Arm) => /_link$/.test(a.road.kind ?? "");
    for (const arm of incoming) {
      const hit = found.get(arm);
      if (hit?.source !== "photo" || hit.kind === "main" || hit.kind === "signal") continue;
      if (link(arm) || roadRank(arm.road) !== top || top < 3) continue;
      const onward = here.some((a) => a !== arm && leaves(a) && !link(a) && roadRank(a.road) === top && Math.cos(a.yaw - arm.yaw) < -0.85);
      const lesser = incoming.filter((a) => a !== arm && (link(a) || roadRank(a.road) < top));
      if (!onward || !lesser.length) continue;
      found.set(arm, { kind: "main", source: "photo" });
      if (lesser.length === 1 && !found.has(lesser[0]!)) found.set(lesser[0]!, { kind: hit.kind, source: "photo" });
    }
    const motorway = here.some((a) => /motorway/.test(a.road.kind ?? "") );
    const signalled = [...found.values()].some((f) => f.kind === "signal");
    for (const arm of incoming) {
      const hit = found.get(arm);
      const rank = roadRank(arm.road);
      let approach: Approach;
      if (hit)
        approach = { arm, rule: hit.kind, source: hit.source };
      else if (ring)
        approach = { arm, rule: arm.road.roundabout ? "main" : "yield", source: "inferred" };
      else if (motorway && here.length <= 4 && /_link$/.test(arm.road.kind ?? "") && main.some((a) => a.road.kind === "motorway" || a.road.kind === "trunk"))
        approach = { arm, rule: "yield", source: "inferred", implicit: true };
      else if (signalled || rank === top || mainArms !== 2)
        approach = {
          arm,
          rule: rank === top && mainArms === 2 && !signalled && here.length > main.length ? "main" : "equal",
          source: "inferred",
        };
      else
        approach = { arm, rule: "yield", source: "inferred", ...(rank === 0 && { implicit: true }) };
      // One confirmed sign settles the junction: do not contradict it.
      if (approach.source === "inferred" && !ring && !approach.implicit) {
        const facts = [...found.values()];
        if (approach.rule === "yield" && facts.some((f) => f.kind === "main") && rank === top) approach.rule = "main";
        if (approach.rule === "main" && facts.some((f) => f.kind === "main") && !main.some((a) => found.get(a)?.kind === "main")) approach.rule = "equal";
      }
      approaches.push(approach);
      const rule = approach.rule;
      if (rule !== "signal" && rule !== "yield" && rule !== "stop") continue;
      if (hit?.node !== undefined) {
        const part = [...walk(arms, arm)].find((p) => p.node === hit.node)!;
        placed.push({ road: part.arm.road, node: hit.node, reverse: part.arm.step === 1, kind: rule, approach });
        continue;
      }
      let want = back(arm, here);
      const steps = [...walk(arms, arm)];
      const available = steps.at(-1)!.from + steps.at(-1)!.length;
      if (rule === "signal")
        for (const s of steps) {
          const at = s.from + s.length;
          if (at > want - 1.5 && at < 16 && s.arm.road.crossings?.some((c) => c.node === s.node)) want = at + 3;
        }
      want = Math.min(want, available * 0.7);
      const s = steps.find((s) => s.from + s.length > want)!;
      const { road, index, step } = s.arm;
      const t = (want - s.from) / s.length;
      const id = fresh--;
      if (!insertions.has(road)) insertions.set(road, []);
      insertions.get(road)!.push({
        segment: step === 1 ? index : index - 1,
        t: step === 1 ? t : 1 - t,
        node: id,
      });
      placed.push({ road, node: id, reverse: step === 1, kind: rule, approach });
    }
  }
  function back(arm: Arm, here: Arm[]) {
    return setback(arm, here);
  }

  for (const road of roads) {
    road.controls = road.controls?.filter((c) => !handled.has(c));
    if (insertions.has(road)) insertPoints(road, insertions.get(road)!);
  }
  for (const { road, node, reverse, kind, approach } of placed) {
    approach.control = node;
    const list = (road.controls ??= []);
    if (list.some((c) => c.node === node && c.reverse === reverse)) continue;
    list.push({
      index: road.nodeIds!.indexOf(node),
      node,
      reverse,
      stop: kind === "stop",
      ...(kind === "yield" && { yield: true }),
      source: approach.source,
      ...(approach.implicit && { implicit: true }),
    });
  }
  for (const road of roads) {
    if (!road.controls?.length) delete road.controls;
    else for (const c of road.controls) c.source ??= "osm";
  }
  // Points moved, so the arms have to be collected again.
  arms = collectArms(roads);
  for (const a of approaches) {
    const { node, road, step } = a.arm;
    a.arm = arms.get(node)!.find((n) => n.road === road && n.step === step)!;
  }
  return { approaches, arms };
}
export { degree, walk, leaves };
