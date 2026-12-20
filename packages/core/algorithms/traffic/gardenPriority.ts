import type { approachMap } from "../roads/approaches.ts";
import { driveAcceleration } from "../driving/drivingSession.ts";
import { lanesFor, roadWidth } from "../roads/lanes.ts";
import { bearing, distance, local, move } from "../roads/geometry.ts";
import type { Point } from "../../data/roads.ts";
import { priorityRule } from "../roads/roadRules.ts";
import { driver, footprint, projected } from "./trafficFootprint.ts";
import type { Actor } from "./trafficSimulation.ts";
import type { TimingFrame } from "../assessment/timing.ts";

export const courtTurnSpeed = 4;

// One authored, unsigned T. Verify both inbound lanes and the actual
// permitted left turn across our path before scheduling the other car.
export function gardenSite(model: ReturnType<typeof approachMap>) {
  const { junctions, graph, unresolved } = model;
  const incoming = junctions.edge(11, 1, false);
  const through = junctions.edge(11, 2, false);
  const court = junctions.edge(12, 0, true);
  const exit = junctions.edge(11, 1, true);
  if (
    !incoming ||
    !through ||
    !court ||
    !exit ||
    incoming.road.name !== "花园街" ||
    court.road.name !== "南苑街" ||
    unresolved.has(11) ||
    unresolved.has(12) ||
    court.to !== incoming.to ||
    junctions.at(11, 1, false)?.kind !== "t" ||
    !graph.successors(incoming).includes(through) ||
    junctions.movement(incoming, through) !== "straight" ||
    !graph.successors(court).includes(exit) ||
    junctions.movement(court, exit) !== "left" ||
    [incoming, court].some((e) =>
      e.road.controls?.some((c) => c.node === e.to),
    ) ||
    priorityRule({ verified: true, entrance: "ordinary", signs: [] }).rule !==
      "right-before-left"
  )
    return;
  const center = incoming.road.points[incoming.i + 1]!;
  const yaw = bearing(incoming.road.points[incoming.i]!, center);
  const right = bearing(court.road.points[court.i + 1]!, center);
  if (Math.sin(yaw - right) < 0.999) return;
  const half = roadWidth(court.road) / 2;
  const lane = lanesFor(court.road, true)[0];
  const out = lanesFor(exit.road, true)[0];
  if (!lane || !out) return;
  // A quarter circle tangent to the northbound and westbound lane centres.
  const radius = 6;
  const pivot = move(center, right, out.offset - radius, lane.offset - radius);
  const curve = Array.from({ length: 10 }, (_, i) =>
    move(pivot, right - (i * Math.PI) / 18, 0, radius),
  );
  return {
    incoming,
    through,
    court,
    exit,
    center,
    yaw,
    right,
    half,
    lane,
    curve,
  };
}
export type GardenSite = NonNullable<ReturnType<typeof gardenSite>>;

// The practice T has an open corner. Check the line from the driver to
// the right-hand approach against other moving vehicle footprints.
function obstructs(a: Actor, eye: Point, target: Point) {
  if (a.kind === "pedestrian" || a.kind === "bicycle") return false;
  const size = footprint[a.kind];
  const from = local(eye, a.p, a.yaw),
    to = local(target, a.p, a.yaw);
  let min = 0,
    max = 1;
  for (const [u, v, h] of [
    [from.ahead, to.ahead, size.length / 2],
    [from.right, to.right, size.width / 2],
  ] as const) {
    if (Math.abs(v - u) < 1e-6) {
      if (Math.abs(u) > h) return false;
      continue;
    }
    const near = (-h - u) / (v - u),
      far = (h - u) / (v - u);
    min = Math.max(min, Math.min(near, far));
    max = Math.min(max, Math.max(near, far));
  }
  return min <= max;
}

type Context = NonNullable<TimingFrame["context"]>;
type Result = { result: "conflict" | "clear" | "unknown"; basis: string };

// Give timing analysis and the examiner the same instantaneous evidence.
// A plausible gap is useful for replay. Only a confirmed overlap of the two
// movements warrants an error, and waiting on its own is never an error.
export function gardenEvidence(
  site: GardenSite,
  ego: { p: Point; yaw: number; speed: number },
  actors: readonly Actor[],
  incoming: Actor | undefined,
  scheduled: boolean,
  context: Context,
): Result {
  const { center, yaw, half, right, lane } = site;
  const q = local(ego.p, center, yaw);
  const eye = move(ego.p, ego.yaw, 0.23, -0.36);
  context.known = true;
  context.node = site.incoming.to;
  context.distance = distance(ego.p, center);
  const path = "直行 · 南苑街右侧来车";
  if (
    !scheduled ||
    Math.cos(yaw - ego.yaw) < 0.94 ||
    q.right <= 0 ||
    q.right > roadWidth(site.incoming.road) / 2
  ) {
    context.clearSeconds = 0;
    return { result: "unknown", basis: path + " · 车辆轨迹或来向不明" };
  }
  // Only watch the scripted car while its footprint can still cut our
  // path. After it clears, check the approach, not the departing vehicle.
  let watch = move(center, right, -24, lane.offset);
  let earliest = Infinity,
    atSpeed = Infinity;
  if (incoming) {
    const pos = local(incoming.p, center, yaw);
    const size = projected(footprint[incoming.kind], incoming.yaw - yaw);
    if (pos.right + size.side > 0 && pos.ahead + size.front > -half) {
      watch = incoming.p;
      const remaining = Math.max(
        0,
        pos.right - size.side - roadWidth(site.incoming.road) / 2,
      );
      earliest = remaining / courtTurnSpeed;
      if (!remaining) atSpeed = 0;
      else if (incoming.speed > 0) atSpeed = remaining / incoming.speed;
    }
  }
  const blind = actors.some((a) => a !== incoming && obstructs(a, eye, watch));
  context.visibility = blind ? "blocked" : "clear";
  if (blind || context.blocked) {
    context.clearSeconds = 0;
    context.priority = "wait";
    return {
      result: "unknown",
      basis: path + (blind ? " · 视野受阻" : " · 前方被占用"),
    };
  }
  // Time for our rear bumper to clear the far kerb. Both bounds use the
  // trainer's acceleration curve. A 2 s margin applies to advice only.
  const span = Math.max(0, -q.ahead + half + driver.length / 2);
  const speed = Math.max(ego.speed, 0);
  const top = Math.sqrt(speed ** 2 + 2 * driveAcceleration(0) * span);
  const quickest = (top - speed) / driveAcceleration(0);
  const slow = driveAcceleration(top);
  const budget = (Math.sqrt(speed ** 2 + 2 * slow * span) - speed) / slow + 2;
  context.conflict = atSpeed <= quickest;
  const free = earliest > budget;
  context.priority = free ? "go" : "wait";
  if (!free) context.clearSeconds = 0;
  if (speed <= 0.2 && -q.ahead >= half + driver.length / 2 && -q.ahead <= 12)
    context.safeGap = free && context.clearSeconds >= 0.5;
  if (context.conflict)
    return {
      result: "conflict",
      basis: path + " · 车头进入交叉区时，右方车辆已进入或即将进入本车通行路径",
    };
  return free
    ? { result: "clear", basis: "花园街直行 · 进入交叉区时右侧没有通行冲突" }
    : { result: "unknown", basis: path + " · 通行间隙不足以确认" };
}
