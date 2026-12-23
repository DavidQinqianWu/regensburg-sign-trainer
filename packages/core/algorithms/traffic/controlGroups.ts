import type { approachMap } from "../roads/approaches.ts";
import { lanesFor, roadWidth } from "../roads/lanes.ts";
import { bearing, distance, mapPoint } from "../roads/geometry.ts";
import type { Point, Road } from "../../data/roads.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import type { Observation, Traffic } from "../../data/traffic.ts";

type Model = ReturnType<typeof approachMap>;
type Mode = "motor" | "bicycle" | "pedestrian" | "unknown";

export type SignalHead = {
  mode: Mode;
  point: Point;
  heading?: number;
  movement?: Observation["movement"];
  observations: Observation[];
};

export type ControlGroup = {
  id: string;
  node: number;
  junction?: number;
  road: Road;
  edge: DirectedEdge;
  reverse: boolean;
  point: Point;
  yaw: number;
  lanes: number[];
  movement: string;
  exits: DirectedEdge[];
  heads: SignalHead[];
  scorable: boolean;
  separatePhase?: boolean;
  reason?: string;
};

export type Facility = {
  observation: Observation;
  kind: "crossing" | "stop-line" | "yield-line";
  point: Point;
  directions: DirectedEdge[];
  inferred: boolean;
  heads: SignalHead[];
  reason?: string;
};

const turns: Record<string, string> = {
  left: "左转",
  right: "右转",
  straight: "直行",
  all: "整条来向",
};
const modeLabel = {
  motor: "机动车",
  bicycle: "自行车",
  pedestrian: "行人",
  unknown: "类型未知",
};
function modeOf(value: string): Mode {
  if (value.includes("--general-")) return "motor";
  if (value.includes("--cyclists")) return "bicycle";
  if (value.includes("--pedestrians")) return "pedestrian";
  return "unknown";
}

const radians = (deg: number) => (deg * Math.PI) / 180;
const yawOf = (edge: DirectedEdge) =>
  bearing(
    edge.road.points[edge.i + Number(edge.reverse)]!,
    edge.road.points[edge.i + Number(!edge.reverse)]!,
  );

// Nearby detections are candidate views of one lamp, never an authority to
// create a new control. Never merge across users, movements or opposing faces.
function physicalHeads(observations: Observation[]) {
  const heads: SignalHead[] = [];
  for (const o of observations) {
    if (o.category !== "signal_head") continue;
    const mode = modeOf(o.value);
    const point = mapPoint(o);
    const match = heads.find(
      (h) =>
        Math.abs(h.point[0] - point[0]) < 1.5 &&
        h.mode === mode &&
        h.movement === o.movement &&
        distance(h.point, point) < 1.5 &&
        (h.heading === o.heading ||
          (h.heading !== undefined &&
            o.heading !== undefined &&
            Math.cos(radians(h.heading - o.heading)) > 0.94)),
    );
    if (match) match.observations.push(o);
    else
      heads.push({
        mode,
        point,
        heading: o.heading,
        movement: o.movement,
        observations: [o],
      });
  }
  return heads;
}

function kindOf(o: Observation): Facility["kind"] | undefined {
  if (o.category === "crossing" || o.value.endsWith("--crosswalk-zebra"))
    return "crossing";
  if (o.category === "stop" || o.value.endsWith("--stop-line"))
    return "stop-line";
  if (o.category === "give_way" || /--(give-way|yield)-line$/.test(o.value))
    return "yield-line";
}

function directionsLabel(edges: DirectedEdge[]) {
  return edges
    .map(
      (e) =>
        (e.road.name || e.road.id) + (e.reverse ? " 逆节点序" : " 顺节点序"),
    )
    .join(" / ");
}

export function buildControlGroups(
  model: Model,
  traffic: Traffic,
  // Take a mapped signal at its word when no photo shows its lamp heads.
  mapped = false,
) {
  const groups: ControlGroup[] = [];
  const facilities: Facility[] = [];
  const unresolved: { observation: Observation; reason: string }[] = [];
  const notes = new Map<Observation, string>();
  const nodes = new Map<number, string>();
  const incoming = new Map<number, DirectedEdge[]>();
  const heads = physicalHeads(traffic.observations);
  const isNode = (o: Observation) =>
    o.source === "osm_node" || o.source === "practice_node";
  const controls = traffic.observations.filter(
    (o) => isNode(o) && (o.category === "signal_node" || kindOf(o)),
  );
  for (const o of controls) incoming.set(Number(o.id), []);
  for (const edge of model.graph.edges) incoming.get(edge.to)?.push(edge);
  const signals = new Map<number, Observation>();

  function note(o: Observation, text: string, reason?: string) {
    if (reason) unresolved.push({ observation: o, reason });
    const label = [text, reason].filter(Boolean).join(" · ");
    notes.set(o, label);
    if (isNode(o)) nodes.set(Number(o.id), label);
  }

  for (const o of controls) {
    const node = Number(o.id);
    const point = mapPoint(o);
    const approaches = incoming
      .get(node)!
      .filter(
        (e) =>
          !o.ways ||
          o.ways.some(
            (ref) =>
              ref.way === e.road.id &&
              (ref.reverse === undefined || ref.reverse === e.reverse),
          ),
      );
    const kind = kindOf(o);
    if (kind) {
      // A stop or give-way node gives a control position, not surveyed paint.
      facilities.push({
        observation: o,
        kind,
        point,
        directions: approaches,
        inferred: o.source !== "practice_node" && kind !== "crossing",
        heads: [],
      });
      continue;
    }
    if (signals.has(node)) continue;
    signals.set(node, o);
    if (!approaches.length) note(o, "信号灯", "未匹配驶入路径");
    for (const edge of approaches) {
      const { road, reverse } = edge;
      const junction = model.junctions.at(road.id, edge.i, reverse);
      const lanes = lanesFor(road, reverse);
      if (!lanes.length) note(o, "信号灯", "车道方向冲突");
      const movements = new Map<string, number[]>();
      // Only authored lane heads may split a clock. A shared through/right
      // lane has one round head, independent of the protected left arrow.
      const separate =
        o.source === "practice_node" &&
        lanes.length === 2 &&
        lanes[0]!.turns.join(";") === "left" &&
        lanes[1]!.turns.join(";") === "through;right";
      for (const lane of lanes) {
        for (const turn of lane.turns.length ? lane.turns : ["all"]) {
          if (separate && turn === "right" && lane.turns.includes("through"))
            continue;
          const key = turn === "through" ? "straight" : turn;
          if (!movements.has(key)) movements.set(key, []);
          movements.get(key)!.push(lane.index);
        }
      }
      for (const [movement, indices] of movements) {
        const exits =
          junction?.exits.filter(
            (exit) =>
              movement === "all" ||
              (separate &&
                movement === "straight" &&
                model.junctions.movement(junction.incoming, exit) ===
                  "right") ||
              model.junctions.movement(junction.incoming, exit) === movement,
          ) ?? [];
        const reason =
          approaches.length !== 1
            ? "多来向待核实"
            : model.unresolved.has(road.id) ||
                !exits.length ||
                junction?.kind === "unknown" ||
                exits.some((e) => model.unresolved.has(e.road.id))
              ? "通行路径待核实"
              : undefined;
        groups.push({
          id: [node, road.id, edge.i, +reverse, movement].join(":"),
          node,
          junction: junction?.node,
          point,
          road,
          edge,
          reverse,
          yaw: yawOf(edge),
          movement,
          lanes: indices,
          exits,
          heads: [],
          scorable: false,
          separatePhase: separate,
          reason,
        });
      }
    }
  }

  // Match independently observed lines only when the nearby controls agree.
  // Never create a priority rule from proximity alone.
  const anchors = [...facilities];
  for (const o of traffic.observations) {
    if (isNode(o)) continue;
    const kind = kindOf(o);
    if (!kind) continue;
    const point = mapPoint(o);
    const candidates = anchors
      .filter((a) => a.kind === kind && distance(a.point, point) < 10)
      .flatMap((a) => a.directions);
    if (kind === "stop-line")
      for (const group of groups)
        if (distance(group.point, point) < 10) candidates.push(group.edge);
    const directions = [...new Set(candidates)].filter(
      (e) =>
        o.heading === undefined ||
        Math.cos(yawOf(e) - radians(o.heading)) > 0.85,
    );
    facilities.push({
      observation: o,
      kind,
      point,
      directions,
      inferred: false,
      heads: [],
    });
  }

  const crossings = facilities.filter((a) => a.kind === "crossing");
  for (const head of heads) {
    let reason: string | undefined;
    let target: string | undefined;
    if (head.mode === "motor") {
      const nearby = groups.filter(
        (g) =>
          Math.abs(g.point[0] - head.point[0]) < 20 &&
          distance(g.point, head.point) <
            Math.min(20, roadWidth(g.road) / 2 + 10),
      );
      const matches = nearby.filter(
        (g) =>
          (head.heading === undefined ||
            Math.cos(g.yaw - radians(head.heading)) > 0.85) &&
          (!head.movement || g.movement === head.movement),
      );
      if (matches.length === 1 && head.heading !== undefined) {
        const group = matches[0]!;
        group.heads.push(head);
        target = group.id;
        reason = group.reason;
      } else
        reason = !nearby.length
          ? "附近无控制节点"
          : !matches.length
            ? "灯头朝向或转向冲突"
            : head.heading === undefined
              ? "灯头朝向未知"
              : "多个候选灯组";
    } else if (head.mode !== "unknown") {
      const matches = crossings.filter(
        (c) =>
          Math.abs(c.point[0] - head.point[0]) < 10 &&
          distance(c.point, head.point) < 10,
      );
      if (matches.length === 1) {
        matches[0]!.heads.push(head);
        target = "过街点候选 " + matches[0]!.observation.id;
      }
      reason = "过街方向待核实";
    } else reason = "未识别适用对象";
    for (const o of head.observations)
      note(
        o,
        [
          modeLabel[head.mode] + "灯头",
          head.observations.length + " 条观测",
          target,
        ]
          .filter(Boolean)
          .join(" · "),
        reason,
      );
  }
  for (const g of groups) {
    if (!g.heads.length && !mapped) g.reason ??= "缺少匹配灯头";
    g.scorable = !g.reason;
  }
  for (const [node, o] of signals) {
    const here = groups.filter((g) => g.node === node);
    if (!here.length) continue;
    const summary = here
      .map(
        (g) =>
          directionsLabel([g.edge]) +
          " " +
          (turns[g.movement] ?? g.movement) +
          " 车道 " +
          g.lanes.map((i) => i + 1).join("/") +
          " · " +
          g.heads.length +
          " 个匹配灯头",
      )
      .join("；");
    const reasons = [
      ...new Set(here.map((g) => g.reason).filter(Boolean)),
    ].join("、");
    note(o, summary, reasons);
  }
  for (const f of facilities) {
    if (!f.directions.length) f.reason = "未匹配来向";
    else if (f.kind !== "crossing" && f.directions.length !== 1)
      f.reason = "多个候选来向";
    const type =
      f.kind === "crossing"
        ? "过街点"
        : f.kind === "stop-line"
          ? "停止线"
          : "让行线";
    note(
      f.observation,
      [
        type + (f.inferred ? "位置估算" : ""),
        directionsLabel(f.directions),
        ...new Set(f.heads.map((h) => modeLabel[h.mode] + "灯头候选")),
      ]
        .filter(Boolean)
        .join(" · "),
      f.reason,
    );
  }
  const forEdge = (edge: DirectedEdge) => groups.filter((g) => g.edge === edge);
  function canScore(
    node: number,
    way: number,
    reverse: boolean,
    lane: number,
    movement?: string,
  ) {
    const matches = groups.filter(
      (g) =>
        g.node === node &&
        g.road.id === way &&
        g.reverse === reverse &&
        g.lanes.includes(lane) &&
        (!movement ||
          g.movement === "all" ||
          g.movement === movement ||
          (g.separatePhase &&
            g.movement === "straight" &&
            movement === "right")),
    );
    return matches.length === 1 && matches[0]!.scorable;
  }
  return {
    groups,
    heads,
    facilities,
    unresolved,
    forEdge,
    canScore,
    describeNode: (node: number | undefined) =>
      node === undefined ? "" : (nodes.get(node) ?? ""),
    describeObservation: (o: Observation) => notes.get(o) ?? "",
  };
}
export type ControlGroups = ReturnType<typeof buildControlGroups>;
