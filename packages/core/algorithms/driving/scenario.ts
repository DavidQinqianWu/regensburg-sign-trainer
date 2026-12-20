import { pilots, type approachMap } from "../roads/approaches.ts";
import { roadWidth } from "../roads/lanes.ts";
import { bearing, distance, move } from "../roads/geometry.ts";
import { roadLimit, ruleVersion } from "../roads/roadRules.ts";
import { candidateMarker, inferSigns } from "../signs/signInference.ts";
import type { Traffic, Marker } from "../../data/traffic.ts";
import { validateScenario } from "../assessment/validation.ts";

type Model = ReturnType<typeof approachMap>;
export type ScenarioKind =
  "right-before-left" | "roundabout" | "merge" | "works";
type Config = { kind: ScenarioKind; version: string; seed: number };
type Location = { way: number; segment: number; reverse: boolean };
export type Scenario = Config &
  Location & {
    at: number;
    node: number;
    ruleVersion: string;
    decision: "wait" | "clear";
    conflict?: Location;
    signs: Marker[];
    hiddenSignIds: string[];
    instruction: string;
    temporaryLimit?: number;
    startsAt?: number;
    endsAt?: number;
  };

const sites = {
  "right-before-left": {
    way: 5122446,
    segment: 0,
    reverse: true,
    at: 40,
    node: 35341615,
    instruction: "观察路口并直行",
    conflict: { way: 529052395, segment: 0, reverse: true },
  },
  roundabout: {
    ...pilots[2]!,
    node: 491997315,
    instruction: "环岛第二个出口驶出",
    conflict: { way: 396955691, segment: 10, reverse: false },
  },
  merge: {
    ...pilots[3]!,
    node: 1043345736,
    instruction: "观察主线车流并汇入 A 93",
    conflict: { way: 308799836, segment: 3, reverse: false },
  },
  works: {
    way: 11843185,
    segment: 3,
    at: 3,
    reverse: false,
    node: 1272012947,
    instruction: "施工路段 · 保持右侧车道直行，观察临时限速",
    conflict: undefined,
  },
};

// Coordinates and driving direction belong to the pinned snapshot. Reject a
// changed connection instead of silently pointing a replay at another site.
export function createScenario(
  model: Model,
  traffic: Traffic,
  config: Config,
): Scenario {
  const { kind, seed } = config;
  const site = sites[kind];
  const { way, segment, reverse, at, instruction, conflict } = site;
  const edge = model.junctions.edge(way, segment, reverse);
  if (!edge || !config.version || !Number.isSafeInteger(seed))
    throw Error("Invalid scenario configuration");
  const scenario: Scenario = {
    ...config,
    way,
    segment,
    reverse,
    at,
    node: site.node,
    instruction,
    ruleVersion,
    decision: conflict && seed % 2 !== 0 ? "wait" : "clear",
    conflict,
    signs: [],
    hiddenSignIds: [],
  };
  if (kind === "works") {
    const road = edge.road,
      a = road.points[segment]!,
      b = road.points[segment + 1]!;
    if (
      distance(a, b) < 135 ||
      roadLimit(road).limit !== 50 ||
      edge.to !== site.node
    )
      throw Error("Construction corridor changed");
    const yaw = bearing(a, b);
    // Oncoming lane narrows. Our lane remains open, with no lane change.
    const events: [number, string][] = [
      [25, "123"],
      [48, "274-30"],
      [73, "121-20"],
      [128, "274-50"],
    ];
    scenario.temporaryLimit = 30;
    scenario.startsAt = 48;
    scenario.endsAt = 128;
    scenario.signs = events.map(([offset, code]) =>
      candidateMarker({
        code,
        way,
        segment,
        reverse,
        node: edge.to,
        version: ruleVersion,
        source: "simulated",
        basis: "施工练习 · 沿当前路段 " + offset + " m",
        point: move(a, yaw, offset, roadWidth(road) / 2 + 0.65),
        heading: ((yaw * 180) / Math.PI + 360) % 360,
        evidence: ["way/" + way, "scenario/works"],
      }),
    );
    scenario.hiddenSignIds = traffic.signs
      .filter(
        (s) =>
          s.candidateWay === way &&
          s.match?.segment === segment &&
          s.match.reverse === reverse &&
          s.code?.startsWith("274-") &&
          s.direction === "estimate",
      )
      .map((s) => s.id);
  } else {
    const j = model.junctions.at(way, segment, reverse);
    const other =
      conflict &&
      model.junctions.edge(conflict.way, conflict.segment, conflict.reverse);
    if (!j || j.node !== site.node || other?.to !== j.node)
      throw Error("Scenario approach changed");
    if (
      (kind === "right-before-left" && j.kind !== "cross") ||
      (kind === "roundabout" && (!j.ring?.closed || j.ring.exits.length < 2)) ||
      (kind === "merge" && j.kind !== "motorway-entry")
    )
      throw Error("Scenario junction changed");
    if (kind !== "merge") {
      const candidates = inferSigns(j, traffic.signs, "training");
      if (
        kind === "right-before-left" &&
        !candidates.some((c) => c.code === null)
      )
        throw Error("Priority evidence changed");
      scenario.signs = candidates
        .filter((c) => c.code !== null)
        .map((c) => candidateMarker({ ...c, source: "simulated" }));
    }
  }
  const issues = validateScenario({
    ...scenario,
    signs: scenario.signs.map((s) => s.code!),
  });
  if (issues.length) throw Error(issues.join(", "));
  return scenario;
}
