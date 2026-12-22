import type { approachMap } from "../roads/approaches.ts";
import { CAR_LENGTH } from "../../config.ts";
import { cityCycleTrack } from "../../practice/cityPaths.ts";
import {
  courtTurnSpeed,
  gardenEvidence,
  gardenSite,
  type GardenSite,
} from "./gardenPriority.ts";
import { driveAcceleration } from "../driving/drivingSession.ts";
import type { ControlGroups, Facility } from "./controlGroups.ts";
import {
  carLanes,
  lanesFor,
  roadWidth,
  sidePaths,
  laneWidth,
} from "../roads/lanes.ts";
import {
  bearing,
  clamp,
  distance,
  delta,
  local,
  move,
} from "../roads/geometry.ts";
import type { Point, Road } from "../../data/roads.ts";
import type { DirectedEdge as Edge } from "../roads/routing.ts";
import { priorityRule, roadLimit } from "../roads/roadRules.ts";
import {
  inActivationRange,
  motorLimit,
  trafficSources,
} from "./localTraffic.ts";
import type { Scenario } from "../driving/scenario.ts";
import type { SignalCycle } from "./signalCycle.ts";
import {
  driver,
  footprint,
  overlaps,
  projected,
  touchesDriver,
  type TrafficKind,
} from "./trafficFootprint.ts";
import {
  corridor,
  end,
  extendRoute,
  fitsLargeVehicle,
  indicatorAt,
  length,
  position,
  start,
  type Leg,
} from "./trafficRoute.ts";
import {
  plannedRingExit,
  fromRight,
  acceleration,
  committedApproach,
  controlAt,
  crossingSeconds,
  reachesJunction,
  circulatingConflict,
  ringCircuit,
  ringDistances,
  stopMargin,
  turnSpeed,
} from "./trafficPriority.ts";
import type { TimingFrame } from "../assessment/timing.ts";
import { busStops, dwellOf, pullOutSignal, signalLead, type BusState, type BusStop } from "./busStops.ts";

type Model = ReturnType<typeof approachMap>;
type Options = {
  seed: number;
  density: number;
  speedLimit?: number;
  hazard?: boolean;
  scenario?: Scenario;
  /** A real road network: other levels, faster roads, several rings. */
  open?: {
    height: (p: Point, road: Road) => number;
    paved?: (p: Point, road?: Road) => boolean;
    stops?: BusStop[];
  };
};
type Ego = {
  p: Point;
  yaw: number;
  speed: number;
  time: number;
  indicator?: number;
  currentEdge?: Edge;
  currentRoad?: Road;
};
export type Actor = {
  at: number; // Signed position along the path in metres, also used for animation.
  id: number;
  kind: TrafficKind;
  variant: number; // Keep the appearance stable across model reuse and replay.
  p: Point;
  yaw: number;
  speed: number;
  braking: boolean;
  indicator: number;
  signalSince?: number;
  way?: number; // Road below the vehicle, for its height.
  atStop?: boolean; // A bus with open doors at its stop.
};
export type TrafficEvent = {
  time: number;
  kind: "hazard" | "brake";
  distance: number;
  actor: number;
  scorable: boolean;
};
export type PriorityEvent = {
  time: number;
  p: Point;
  road: Road;
  node: number;
  result: "conflict" | "clear" | "unknown";
  basis: string;
};
type Mobile = Actor & {
  path: Leg[];
  cruise: number;
  pace: number;
  depart: number;
  stopped: WeakSet<Leg>;
  waiting?: { since: number; node: number };
  crossing?: Facility;
  hazard?: boolean;
  conflict?: boolean;
  track?: boolean;
  background?: boolean;
  y?: number;
  bus?: BusState;
  yielding?: number; // Since when it waits for traffic from the right.
};
// Far away from everything. Stands in for a player on another level.
const elsewhere: Point = [1e7, 1e7];
// Bias ordinary traffic towards passenger cars. These are simulation
// weights, independent of the street, signal timing and route selection.
function vehicleKind(roll: number) {
  if (roll < 0.76) return "car";
  if (roll < 0.88) return "truck";
  if (roll < 0.96) return "bus";
  return "schoolBus";
}
const queueGap = 1.8;
// Drive into the opposite lane of Garden Street along a tangent left turn,
// then rejoin the ordinary lane and obey the yield line at its western end.
function fromCourt(model: Model, site: GardenSite, approach: number) {
  const { court, exit, center, right, lane, curve } = site;
  const points = [move(center, right, -approach, lane.offset), ...curve];
  let at = 0;
  const path: Leg[] = points.slice(1).map((b, i) => {
    const a = points[i]!,
      start = at;
    at += distance(a, b);
    return {
      edge: court,
      a,
      yaw: bearing(a, b),
      lane: 0,
      offset: 0,
      start,
      end: at,
      turn: -1,
    };
  });
  const onward = corridor(model, exit, 0, 0);
  const first = onward[0]!;
  const trim = local(curve.at(-1)!, first.a, first.yaw).ahead;
  first.a = move(first.a, first.yaw, trim);
  for (const leg of onward) {
    leg.start += at - trim;
    leg.end += at - trim;
  }
  first.start = at;
  return path.concat(onward);
}

export function createTrafficSimulation(
  model: Model,
  controls: ControlGroups,
  cycle: SignalCycle,
  options: Options,
) {
  const { scenario } = options;
  const actors: Mobile[] = [];
  const events: TrafficEvent[] = [];
  const priorityEvents: PriorityEvent[] = [];
  const context: NonNullable<TimingFrame["context"]> = {
    known: false,
    conflict: false,
    blocked: false,
    clearSeconds: 0,
    distance: Infinity,
    node: scenario?.node,
  };
  const density = clamp(Math.floor(options.density), 0, 3);
  const practice = !scenario && !options.hazard;
  const sources =
    practice && density ? trafficSources(model.graph.edges, options.seed) : [];
  const ring = model.roads.find((r) => r.roundabout);
  const { open } = options;
  const stops = busStops(open?.stops);
  const playerOnRing = ring && ringDistances(ring);
  const circuits = new Map<Road, ReturnType<typeof ringDistances>>();
  if (open)
    for (const r of model.junctions.rings) {
      if (!r.closed) continue;
      const edges = r.nodes.flatMap(
        (node) =>
          model.graph.edges.find((e) => e.from === node && e.road.roundabout) ??
          [],
      );
      if (edges.length !== r.nodes.length) continue;
      const circuit = ringCircuit(edges);
      for (const e of edges) circuits.set(e.road, circuit);
    }
  const ringPoints = open
    ? model.junctions.rings.flatMap((r) =>
        r.entrances.slice(0, 1).map((e) => end(e)),
      )
    : (ring?.points ?? []);
  // Equal streets without any sign: the car from the right goes first.
  const equal = new Map<Edge, Edge[]>();
  if (open) {
    const into = new Map<number, Edge[]>();
    for (const e of model.graph.edges) {
      if (!into.has(e.to)) into.set(e.to, []);
      into.get(e.to)!.push(e);
    }
    const released = (e: Edge) =>
      e.road.controls?.some((c) => c.node === e.from && c.reverse === e.reverse);
    for (const list of into.values()) {
      if (list.length < 3) continue;
      const free = list.filter(
        (e) => !e.road.roundabout && !released(e) && !/motorway|trunk/.test(e.road.kind ?? ""),
      );
      if (free.length < 2 || list.some((e) => e.road.roundabout)) continue;
      for (const e of free) {
        const yaw = bearing(start(e), end(e));
        const right = free.filter(
          (o) => Math.sin(yaw - bearing(start(o), end(o))) > 0.6,
        );
        // Along a priority road the side arms are the ones that yield.
        if (right.length && !list.some((o) => released(o))) equal.set(e, right);
      }
    }
  }
  const apart = (a: { y?: number }, b: { y?: number }) =>
    a.y !== undefined && b.y !== undefined && Math.abs(a.y - b.y) > 2.5;
  const crossingTraffic = new Map<number, Leg>();
  const exitQueues = new Map<Edge, number>();
  // The mapped bars sit one edge before the shared node. Through
  // traffic on the main road has no bar but still needs a clear exit.
  const sideArms = new Set(
    model.graph.edges.filter((e) =>
      e.road.controls?.some(
        (c) =>
          c.node === e.from && c.reverse === e.reverse && (c.stop || c.yield),
      ),
    ),
  );
  const priorityNodes = new Set([...sideArms].map((e) => e.to));
  let nextFill = 0;
  let nextSource = 0;
  const motorCount = () =>
    actors.filter((a) => a.kind !== "pedestrian" && a.kind !== "bicycle")
      .length;
  const hasEncounter = () => actors.some((a) => !a.track && !a.background);
  const track =
    practice && density >= 2 ? cityCycleTrack(model.roads) : undefined;
  const garden = practice ? gardenSite(model) : undefined;
  let priorityCar: Mobile | undefined;
  let lastFront: number | undefined;
  let pending: PriorityEvent | undefined;
  let priorityEntry: PriorityEvent | undefined;
  let scheduled = false;
  let nearTrack = false;
  let seed = options.seed | 0,
    serial = 0;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let focus: Point | undefined;
  let generated = false;
  let lastOrigin: Point | undefined;
  let hazard: TrafficEvent | undefined;
  let braked = false;
  let previousSpeed = 0;
  const visible: Actor[] = [];
  // Only this scripted exercise assumes an open view and a closed roster
  // of traffic. Other scenarios cannot infer visibility from an empty street.
  let drill:
    | {
        incoming: Edge;
        cross: Leg[];
        nodeAt: number;
        launches: number[];
      }
    | undefined;

  function add(
    ego: Ego,
    kind: Actor["kind"],
    path: Leg[],
    at: number,
    speed?: number,
    delay = 0,
  ) {
    const cruise = speed ?? cruisingSpeed(kind);
    const half = footprint[kind].length / 2;
    if (
      kind !== "pedestrian" &&
      kind !== "bicycle" &&
      motorCount() >= motorLimit
    )
      return;
    if (!path.length || at >= path.at(-1)!.end - Math.max(2, half)) return;
    // Unknown signal associations otherwise read as permanent red. Avoid
    // scheduling a vehicle on a route with no possible release.
    if (
      kind !== "pedestrian" &&
      path.some(({ edge, lane, yaw }) => {
        if (
          !edge.road.controls?.some(
            (c) =>
              c.node === edge.to &&
              c.reverse === edge.reverse &&
              !c.stop &&
              !c.yield,
          )
        )
          return false;
        const groups = controls.groups.filter(
          (g) =>
            g.node === edge.to &&
            g.road === edge.road &&
            Math.cos(g.yaw - yaw) > 0.85 &&
            g.lanes.includes(lane),
        );
        return !groups.length || groups.some((g) => g.edge !== edge);
      })
    )
      return;
    const p = position(path, at);
    if (
      distance(p, ego.p) < Math.max(4, half + CAR_LENGTH / 2 + 1) ||
      actors.some(
        (a) =>
          distance(a.p, p) <
          Math.max(4.8, half + footprint[a.kind].length / 2 + 1),
      )
    )
      return;
    const first = path.find((l) => l.end > at)!;
    const actor: Mobile = {
      way: first.edge.road.id,
      y: open?.height(p, first.edge.road),
      id: ++serial,
      kind,
      variant: Math.floor(random() * 65536),
      path,
      at,
      p,
      yaw: path.find((l) => l.end > at)!.yaw,
      speed: 0,
      cruise,
      pace: speed === undefined && model.limitAt ? cruise / (50 / 3.6) : 1,
      signalSince: ego.time,
      depart: ego.time + delay,
      stopped: new WeakSet(),
      indicator:
        kind === "pedestrian" || kind === "bicycle"
          ? 0
          : indicatorAt(path, at, half),
      braking: false,
      ...(kind === "bus" && open?.stops && { bus: { served: new WeakSet(), pull: 0 } }),
    };
    actors.push(actor);
    return actor;
  }

  function pedestrian(
    ego: Ego,
    leg: Leg,
    at: number,
    emergency: boolean,
    facility?: Facility,
  ) {
    const half = roadWidth(leg.edge.road) / 2 + 0.65;
    const a = move(leg.a, leg.yaw, at - leg.start, half);
    const person = add(
      ego,
      "pedestrian",
      [
        {
          ...leg,
          a,
          yaw: leg.yaw - Math.PI / 2,
          offset: 0,
          start: 0,
          end: 2 * half,
        },
      ],
      0,
      emergency ? 2.7 : 1.55,
    );
    if (!person) return;
    person.crossing = facility;
    person.hazard = emergency;
    // Reach the player's lane after a short, visible curbside approach.
    if (emergency) person.cruise = clamp((half - leg.offset) / 1.45, 1.1, 3.8);
    if (emergency) {
      const available =
        distance(ego.p, move(a, leg.yaw, 0, -half + leg.offset)) -
        CAR_LENGTH / 2;
      // Simulation budget: reaction allowance plus braking at the player's
      // modelled deceleration. Impossible cases remain feedback-only.
      hazard = {
        kind: "hazard",
        time: ego.time,
        distance: available,
        actor: person.id,
        scorable: available >= ego.speed * 0.9 + ego.speed ** 2 / 16 + 1,
      };
      events.push(hazard);
    }
  }

  // Ordinary drivers choose a stable cruising pace for a clear 50 km/h
  // road. Scale it down for lower limits, independently of scoring tolerance.
  function cruisingSpeed(kind: TrafficKind) {
    return ((kind === "car" ? 37 : 33) + 13 * random()) / 3.6;
  }

  function roadSpeed(a: Mobile, leg: Leg) {
    const plannedSpeed = (edge: Edge, p: Point) => {
      const kmh =
        edge.road.kind === "living_street"
          ? 7
          : (model.limitAt?.(edge, p) ??
            roadLimit(edge.road, edge.reverse).limit ??
            30);
      return (a.pace * kmh) / 3.6;
    };
    let speed = Math.min(
      a.cruise,
      (options.speedLimit ?? Infinity) / 3.6,
      plannedSpeed(leg.edge, a.p),
    );
    const slowTo = (v: number, at: number) => {
      // Comfortable deceleration of 2.5 m/s².
      speed = Math.min(speed, Math.sqrt(v * v + 5 * Math.max(0, at - a.at)));
    };
    const sight = open ? Math.max(40, a.speed ** 2 / 5 + 12) : 40;
    // Brake before the sign, bend or junction. Look across short segments
    // and reserve the last few metres for the turning arc.
    for (let i = a.path.indexOf(leg); i < a.path.length; i++) {
      const l = a.path[i]!;
      const from = Math.max(a.at, l.start);
      if (from - a.at > sight) break;
      if (model.limitAt) {
        const first = l.start + 4 * Math.ceil((from - l.start) / 4);
        for (let at = first; at <= Math.min(a.at + sight, l.end); at += 4) {
          const p = move(l.a, l.yaw, at - l.start);
          slowTo(plannedSpeed(l.edge, p), Math.max(l.start, at - 4));
        }
      }
      if (l.turn || l.corner) slowTo(turnSpeed, l.end - (l.corner ?? 4));
      const next = a.path[i + 1];
      if (next && !l.corner && model.limitAt) {
        const angle = Math.abs(delta(next.yaw, l.yaw));
        if (angle > 0.05) {
          const radius =
            Math.min(l.end - l.start, next.end - next.start) / angle;
          slowTo(Math.sqrt(2.2 * radius), l.end - 3);
        }
      }
    }
    if (
      a.path.some((l) => l.corner && a.at >= l.end && a.at < l.end + l.corner)
    )
      speed = Math.min(speed, turnSpeed);
    return speed;
  }

  function fillNearby(ego: Ego, current: Edge) {
    const initial = nextFill === 0;
    nextFill = ego.time + 0.5;
    const busy =
      controls.groups.some((g) => distance(g.point, ego.p) < 52) ||
      ringPoints.some((p) => distance(p, ego.p) < 52);
    const target = open
      ? [0, 9, 17, 26][density]!
      : busy
        ? density === 3
          ? 25
          : 20
        : [0, 8, 12, 15][density]!;
    let remaining = target - motorCount();
    if (remaining <= 0) return;
    const draining = new Set<number>();
    // Let existing priority traffic drain before replenishing a busy
    // approach. A wait never gives anyone permission to force a gap.
    for (const a of actors)
      if (a.waiting && ego.time - a.waiting.since >= 6)
        draining.add(a.waiting.node);
    // Resume the seeded rotation where the last fill left off. Always
    // starting at the first source can feed a single approach forever.
    const first = nextSource;
    for (let i = 0; i < sources.length && remaining > 0; i++) {
      const index = (first + i) % sources.length;
      const source = sources[index]!;
      const { edge, lane, at, p } = source;
      if (ego.time < source.ready || !inActivationRange(p, ego, initial, !!open))
        continue;
      // The starting lane already has its own queue. Leave room both
      // upstream and downstream when reusing an entry in moving traffic.
      if (initial && current === edge && local(p, ego.p, ego.yaw).ahead > 0)
        continue;
      if (actors.some((a) => distance(p, a.p) < 9)) continue;
      const path = corridor(model, edge, at, lane, true);
      if (!path.length || path.at(-1)!.end < 60) continue;
      // Replenished cars start at road speed. Never insert one into
      // an accepted gap inside the local 120 m activation range.
      if (
        path.some(
          (l) =>
            draining.has(l.edge.to) ||
            (l.end <= 120 && crossingTraffic.has(l.edge.to)),
        )
      )
        continue;
      // Buses run where the map has stops, one or two at a time.
      const buses = actors.filter((a) => a.kind === "bus").length;
      const kind = buses < (density > 1 ? 2 : 1) && stops.serves(path) ? "bus" : "car";
      const car = add(ego, kind, path, 0);
      if (!car) continue;
      car.background = true;
      if (!initial) car.speed = roadSpeed(car, path[0]!);
      source.ready = ego.time + 12;
      if (!initial) nextSource = (index + 1) % sources.length;
      remaining--;
    }
  }

  // The separate cycle track has its own two directions. It is not a
  // lane of a turning motor vehicle or a continuation of its signal plan.
  function riders(ego: Ego, edge: Edge) {
    if (!track) return;
    const { x, laneOffset, end, outer } = track;
    const nearby = Math.abs(ego.p[0] - x) < 28 && Math.abs(ego.p[1]) < end + 12;
    if (!nearby) {
      nearTrack = false;
      return;
    }
    if (nearTrack || actors.some((a) => a.track)) return;
    if (edge.road !== outer && Math.sin(ego.yaw) > 0) return;
    nearTrack = true;
    const segment = outer.points.findIndex(
      (p, i) => p[1] < 0 && outer.points[i + 1]?.[1] === 0,
    );
    for (const side of [-1, 1]) {
      const parallel = model.junctions.edge(outer.id, segment, side > 0);
      if (!parallel) continue;
      const leg: Leg = {
        edge: parallel,
        a: [x + laneOffset * side, end * side],
        yaw: side > 0 ? 0 : Math.PI,
        lane: 0,
        offset: 0,
        start: 0,
        end: end * 2,
        turn: 0,
      };
      const bike = add(ego, "bicycle", [leg], 1, 4 + random());
      if (bike) bike.track = true;
    }
  }

  // The cycle facility on the right of an edge, as part of the road or as a
  // path of its own beside it.
  function cycleSide({ road, reverse }: Edge) {
    const own = sidePaths(road).find(
      (s) => s.kind === "cycleway" && (reverse ? -s.offset : s.offset) > 0,
    );
    if (own) return Math.abs(own.offset);
    return road.cyclePath?.[reverse ? "left" : "right"];
  }
  // One cyclist some way ahead, riding straight on where the driver may want
  // to turn right. The ride ends where the mapped facility does.
  function rideAhead(ego: Ego, edge: Edge, at: number, lane: number) {
    if (actors.some((a) => a.kind === "bicycle")) return;
    const from = 45 + random() * 40;
    const legs: Leg[] = [];
    for (const l of corridor(model, edge, at, lane, true)) {
      if (l.end <= from) continue;
      const offset = cycleSide(l.edge);
      if (offset === undefined || l.edge.road.roundabout) break;
      legs.push({ ...l, offset, turn: 0, corner: undefined });
      if (l.turn) break;
    }
    if (!legs.length) return;
    const begin = Math.max(from, legs[0]!.start + 1);
    if (legs.at(-1)!.end - begin < 40) return;
    const rider = add(ego, "bicycle", legs, begin, 3.8 + random() * 1.2);
    if (rider) rider.background = true;
  }

  function populate(ego: Ego, edge: Edge) {
    const at = clamp(
      local(ego.p, start(edge), bearing(start(edge), end(edge))).ahead,
      0,
      length(edge),
    );
    const lane = carLanes(edge.road, edge.reverse).at(-1)?.index ?? 0;
    const path = corridor(model, edge, at, lane);
    if (!path.length) return;
    if (options.hazard && (!scenario || generated)) {
      if (
        hazard ||
        ego.speed < 4 ||
        edge.road.roundabout ||
        edge.road.tunnel ||
        ["motorway", "motorway_link"].includes(edge.road.kind ?? "")
      )
        return;
      const out = Math.max(11, ego.speed * 1.4 + ego.speed ** 2 / 16);
      const leg = path.find((l) => l.end > out && l.edge.road === edge.road);
      if (leg && Math.cos(leg.yaw - ego.yaw) > 0.94)
        pedestrian(ego, leg, out, true);
      return;
    }
    if (scenario) {
      if (generated) return;
      generated = true;
      if (scenario.kind === "works") return;
      const j = model.junctions.at(edge.road.id, edge.i, edge.reverse);
      if (!j || j.node !== scenario.node) return;
      focus = end(j.incoming);
      if (scenario.decision === "clear") {
        context.known = true;
        return;
      }
      const ref = scenario.conflict;
      const c = ref && model.junctions.edge(ref.way, ref.segment, ref.reverse);
      if (!c || c.to !== j.node) return;
      let first = c,
        run = length(c);
      while (run < 24) {
        const prev = model.junctions.edge(
          first.road.id,
          first.i + (first.reverse ? 1 : -1),
          first.reverse,
        );
        if (!prev || !model.graph.successors(prev).includes(first)) break;
        run += length(prev);
        first = prev;
      }
      const gapExercise =
        scenario.kind === "right-before-left" &&
        scenario.seed === 3 &&
        options.seed === 3 &&
        !options.hazard &&
        j.incoming === edge &&
        j.kind === "cross" &&
        first === c &&
        run >= 56 &&
        !scenario.signs.length &&
        local(start(c), focus, bearing(start(edge), focus)).right > 0 &&
        j.exits.some(
          (exit) => model.junctions.movement(edge, exit) === "straight",
        ) &&
        priorityRule({ verified: true, entrance: "ordinary", signs: [] })
          .rule === "right-before-left";
      const cross = corridor(
        model,
        first,
        Math.max(0, run - (gapExercise ? 56 : 24)),
        carLanes(first.road, first.reverse).at(-1)?.index ?? 0,
        false,
        c,
      );
      const through = cross.find((l) => l.edge === c);
      if (!through || cross.at(-1)!.end < through.end + 3) return;
      const car = add(
        ego,
        "car",
        cross,
        Math.max(0, through.end - 24),
        Math.min(7, Math.max(3, through.end / 3)),
      );
      if (car) {
        car.conflict = true;
        context.known = true;
        if (
          gapExercise &&
          cross[1] &&
          model.junctions.movement(c, cross[1].edge) === "straight"
        )
          drill = {
            incoming: edge,
            cross,
            nodeAt: through.end,
            launches: [8.5, 22.5].map((t) => t + ego.time),
          };
      }
      return;
    }
    if (
      !density ||
      hasEncounter() ||
      (lastOrigin && distance(lastOrigin, ego.p) < 45)
    )
      return;
    lastOrigin = ego.p;
    if (open && density >= 2) rideAhead(ego, edge, at, lane);
    // Keep an ordinary leading queue out of the authored crossing.
    if (garden && path.some((l) => l.edge === garden.incoming)) return;
    const cross = path.find(
      (l) =>
        l.end >= 15 &&
        l.end < 55 &&
        l.edge.road.crossings?.some((c) => c.node === l.edge.to),
    );
    if (cross) {
      const f = controls.facilities.find(
        (f) => f.kind === "crossing" && f.directions.includes(cross.edge),
      );
      if (
        f &&
        !f.reason &&
        ((f.observation.crossing !== "traffic_signals" && !f.heads.length) ||
          cycle.plans.some((p) =>
            p.slots.some((s) => s.crossing === f && s.mode === "pedestrian"),
          ))
      )
        pedestrian(ego, cross, cross.end, false, f);
    }
    const turn = path.find((l) => l.turn === 1 && l.end > 14);
    if (turn && density >= 2 && !cross && !open) {
      // Only pair this unsignalised conflict with a mapped straight cycle
      // lane on both sides. A motor turn phase cannot release a cyclist.
      const before = path.slice(0, path.indexOf(turn) + 1);
      const straight = model.graph
        .successors(turn.edge)
        .find(
          (e) =>
            model.junctions.movement(turn.edge, e) === "straight" &&
            length(e) >= 7 &&
            cycleSide(e) !== undefined &&
            !e.road.controls?.some((c) => c.node === e.to) &&
            !model.unresolved.has(e.road.id),
        );
      if (
        straight &&
        before.every(
          (l) =>
            cycleSide(l.edge) !== undefined &&
            !l.edge.road.controls?.some((c) => c.node === l.edge.to),
        )
      ) {
        const bikePath = before.map((l) => ({
          ...l,
          offset: cycleSide(l.edge)!,
          turn: 0,
        }));
        bikePath.push({
          edge: straight,
          a: start(straight),
          yaw: bearing(start(straight), end(straight)),
          offset: cycleSide(straight)!,
          lane: 0,
          start: turn.end,
          end: turn.end + 6,
          turn: 0,
        });
        add(ego, "bicycle", bikePath, 9, 4.2);
      }
    }
    // On subsequent stretches the local stream supplies the cars. Don't
    // materialise a fresh leading queue ten metres ahead of a moving driver.
    if (sources.length && nextFill > 0) return;
    const limit =
      path.find((l) =>
        l.edge.road.controls?.some(
          (c) => c.node === l.edge.to && c.reverse === l.edge.reverse,
        ),
      )?.end ?? Infinity;
    const room = Math.min(
      limit,
      cross?.end ?? Infinity,
      path.at(-1)!.end,
      (turn?.end ?? Infinity) - 1,
    );
    // Place each vehicle by its rear bumper so a longer model cannot
    // consume the preceding gap. Allow one large vehicle in any slot.
    let rear = 9.5 + random() * 4;
    // The initial route may end just before the ring. If the last fork
    // is already behind us, a heavy vehicle cannot divert on extension.
    const tail = path.at(-1)!.edge;
    const ringAhead = model.junctions.at(
      tail.road.id,
      tail.i,
      tail.reverse,
    )?.ring;
    let large = false;
    for (let i = 0; i < density; i++) {
      let kind: TrafficKind = large ? "car" : vehicleKind(random());
      const size = footprint[kind];
      if (
        kind !== "car" &&
        (ringAhead ||
          rear + size.length + queueGap >= room ||
          path.some(({ edge }) => !fitsLargeVehicle(edge, size.width)))
      )
        kind = "car";
      const nose = rear + footprint[kind].length;
      if (nose + queueGap >= room) break;
      const vehicle = add(ego, kind, path, (rear + nose) / 2);
      if (vehicle && kind !== "car") large = true;
      rear = nose + 4 + random() * 3;
    }
  }
  // Check the actual receiving lane. For a roundabout, check beyond
  // the planned exit instead of extending a short chord across the ring.
  function exitBlocked(a: Mobile, approach: Leg | undefined, ego: Ego) {
    if (!sources.length || !approach) return false;
    let index = a.path.indexOf(approach) + 1;
    const viaRing = a.path[index]?.edge.road.roundabout;
    while (a.path[index]?.edge.road.roundabout) index++;
    const exit = a.path[index];
    if (!exit) return false;
    const { yaw } = exit;
    const origin = move(exit.a, yaw, 0, exit.offset);
    const size = footprint[a.kind];
    // Leave the central six metres clear on the far side of the junction.
    const required =
      6 +
      size.length +
      queueGap +
      (viaRing ? (exitQueues.get(exit.edge) ?? 0) : 0);
    // A red light can compress the queue while we're going around.
    // Include cars still moving between the merge and the nearest queue.
    let rear = Infinity;
    const rolling: { position: number; length: number }[] = [];
    function check(other: Ego | Actor, box: typeof driver) {
      if (Math.cos(other.yaw - yaw) < 0.8) return;
      const q = local(other.p, origin, yaw);
      if (
        Math.abs(q.right) >= (size.width + box.width) / 2 ||
        q.ahead + box.length / 2 <= -4
      )
        return;
      if (other.speed < (viaRing ? turnSpeed : 1))
        rear = Math.min(rear, q.ahead - box.length / 2);
      else if (viaRing && q.ahead > 0)
        rolling.push({ position: q.ahead, length: box.length });
    }
    check(ego, driver);
    for (const other of actors)
      if (
        other !== a &&
        other.kind !== "pedestrian" &&
        other.kind !== "bicycle"
      )
        check(other, footprint[other.kind]);
    let free = rear;
    for (const car of rolling)
      if (car.position < rear) free -= car.length + queueGap;
    return free < required;
  }

  // A cyclist going the same way reaches the corner before a turning car.
  const passesCorner = (rider: Mobile, leg: Leg) => {
    if (Math.cos(rider.yaw - leg.yaw) < 0.8) return false;
    const q = local(end(leg.edge), rider.p, rider.yaw);
    return (
      q.ahead > -4 &&
      q.ahead < 6 + 3.5 * rider.speed &&
      Math.abs(q.right) < roadWidth(leg.edge.road) + 6
    );
  };
  // Signal right, stand at the sign, signal left, then pull out.
  function callAtStop(a: Mobile, bus: BusState, ego: Ego) {
    const front = a.at + footprint[a.kind].length / 2;
    const halt = stops.next(a.path, front, bus);
    const result: { gap: number; signal?: number } = { gap: Infinity };
    if (bus.leaving !== undefined) {
      if (a.at - bus.leaving < 9) result.signal = -1;
      else bus.leaving = undefined;
    }
    a.atStop = false;
    bus.halt = undefined;
    if (!halt) return result;
    const wait = halt.at - front;
    if (wait < 16) bus.halt = halt.stop;
    if (wait < signalLead) result.signal = 1;
    result.gap = Math.max(0, wait);
    if (wait > 0.4 || a.speed > 0.05) return result;
    a.atStop = true;
    bus.since ??= ego.time;
    const left = bus.since + dwellOf(a.id) - ego.time;
    if (left < pullOutSignal) result.signal = -1;
    if (left > 0) return result;
    // Others have to let a bus out, but it never cuts in front of a car
    // that is already beside it.
    const beside = local(ego.p, a.p, a.yaw);
    if (Math.abs(beside.ahead) < 13 && Math.abs(beside.right) < 5 && Math.abs(ego.speed) > 0.5) return result;
    bus.served.add(halt.stop);
    bus.since = undefined;
    bus.leaving = a.at;
    bus.last = { name: halt.stop.name, at: halt.at };
    a.atStop = false;
    return { gap: Infinity, signal: -1 };
  }
  function driveActor(
    a: Mobile,
    ego: Ego,
    dt: number,
    actors: readonly Mobile[],
  ) {
    const leg = a.path.find((l) => l.end > a.at);
    if (!leg) return false;
    if (open && a.kind !== "pedestrian" && a.kind !== "bicycle") {
      const kmh =
        leg.edge.road.kind === "living_street"
          ? 7
          : (model.limitAt?.(leg.edge, a.p) ?? 30);
      a.cruise = (a.pace * kmh) / 3.6;
    }
    const { edge } = leg;
    const walk = a.kind === "pedestrian";
    const motor = !walk && a.kind !== "bicycle";
    const size = footprint[a.kind];
    const half = size.length / 2;
    const heavy = motor && a.kind !== "car";
    let target = ego.time < a.depart ? 0 : a.cruise;
    let gap = Infinity;
    let signalling: number | undefined;
    if (a.track) {
      // Do not ride through vehicles that are already blocking the crossing.
      function stopBefore(
        vehicle: Pick<Actor, "p" | "yaw">,
        box: typeof driver,
      ) {
        const q = local(vehicle.p, a.p, a.yaw);
        const { front, side } = projected(box, vehicle.yaw - a.yaw);
        if (q.ahead > 0 && Math.abs(q.right) < side + size.width / 2)
          gap = Math.min(gap, Math.max(0, q.ahead - front - half - 0.65));
      }
      if (Math.abs(ego.speed) < 0.2) stopBefore(ego, driver);
      for (const other of actors)
        if (!other.track) stopBefore(other, footprint[other.kind]);
      if (gap < 1e-6) gap = 0;
      target = Math.min(target, Math.sqrt(5 * gap));
    } else if (walk) {
      const f = a.crossing;
      if (f && a.at === 0) {
        if (f.observation.crossing === "traffic_signals" || f.heads.length) {
          if (cycle.crossing(f, "pedestrian", ego.time) !== 2) target = 0;
        } else if (distance(ego.p, f.point) < Math.max(7, ego.speed * 1.6))
          target = 0;
      }
    } else {
      const tail = a.path.at(-1)!;
      const reserve = open ? Math.max(45, a.speed ** 2 / 5 + 40) : 45;
      if (motor && practice && !tail.terminal && tail.end - a.at < reserve) {
        const queue = actors.filter((other) => other.path === a.path);
        const rear = Math.min(...queue.map((other) => other.at));
        const width = Math.max(
          ...queue.map((other) =>
            other.kind === "car" ? 0 : footprint[other.kind].width,
          ),
        );
        while (a.path[0]!.end < rear - 12) a.path.shift();
        extendRoute(model, a.path, tail.end + 125, width);
      }
      // At the border of a real map there is nowhere to go. Leave the scene
      // once the driver is far enough away not to miss the car.
      if (open && tail.terminal && tail.end - a.at < 25 && distance(ego.p, a.p) > 70)
        return false;
      // At a genuine dead end stay in the lane until distance retirement.
      if (motor && tail.terminal)
        gap = Math.min(gap, tail.end - a.at - half - 0.55);
      if (motor) target = Math.min(target, roadSpeed(a, leg));
      if (a.bus) {
        const halted = callAtStop(a, a.bus, ego);
        gap = Math.min(gap, halted.gap);
        signalling = halted.signal;
      }
      if (
        motor &&
        garden &&
        (edge === garden.incoming || edge === garden.court)
      ) {
        const yaw = edge === garden.incoming ? garden.yaw : garden.right;
        const wait =
          local(garden.center, a.p, yaw).ahead -
          half -
          garden.half -
          stopMargin;
        const priority = (other: Ego | Mobile) =>
          fromRight(other, garden.center, yaw);
        if (
          wait >= -1e-6 &&
          (priority(ego) ||
            actors.some((other) => other !== a && priority(other)))
        )
          gap = Math.min(gap, Math.max(0, wait));
      }
      for (let index = 0; index < a.path.length; index++) {
        const check = a.path[index]!;
        const d = check.end - a.at;
        if (d <= 0) continue;
        if (d - half > (open ? Math.max(42, a.speed ** 2 / 7 + 15) : 42))
          continue;
        // Right before left, unless everybody is waiting for each other.
        const rivals = motor && equal.get(check.edge);
        if (rivals) {
          const center = end(check.edge);
          const wait = d - half - roadWidth(check.edge.road) / 2 - 2.2;
          const comes = (o: Ego | Mobile) =>
            rivals.some((r) => {
              const yaw = bearing(start(r), end(r));
              if (Math.cos(o.yaw - yaw) < 0.8) return false;
              const q = local(center, o.p, yaw);
              return (
                Math.abs(q.right) < roadWidth(r.road) &&
                q.ahead > -1 &&
                q.ahead < 9 + 3 * Math.abs(o.speed)
              );
            });
          if (
            wait >= -1e-6 &&
            (comes(ego) || actors.some((o) => o !== a && comes(o)))
          ) {
            if (a.speed < 0.1) a.yielding ??= ego.time;
            if (
              a.yielding === undefined ||
              ego.time - a.yielding < 5 + (a.id % 5)
            )
              gap = Math.min(gap, wait);
          } else if (wait >= -1e-6) a.yielding = undefined;
        }
        const beforeJunction = d - half - 5.5;
        if (
          motor &&
          beforeJunction >= -1e-6 &&
          !check.turn &&
          !check.corner &&
          !check.edge.road.roundabout &&
          !sideArms.has(check.edge) &&
          (priorityNodes.has(check.edge.to) ||
            check.edge.to === garden?.incoming.to) &&
          exitBlocked(a, check, ego)
        )
          gap = Math.min(gap, beforeJunction);
        // Even a priority driver must leave room for a car already
        // crossing the lane, e.g. if its turn is slower than expected.
        const crossingCar = crossingTraffic.get(check.edge.to);
        if (
          motor &&
          !check.turn &&
          !check.edge.road.roundabout &&
          crossingCar &&
          Math.abs(Math.cos(crossingCar.yaw - check.yaw)) < 0.65
        ) {
          gap = Math.min(
            gap,
            d - half - roadWidth(crossingCar.edge.road) / 2 - queueGap,
          );
        }
        if (motor && check.turn === -1 && check.corner) {
          const center = end(check.edge);
          const wait = d - check.corner - half;
          const oncoming = (other: Ego | Actor) => {
            if (Math.cos(other.yaw - check.yaw) > -0.85) return false;
            const q = local(center, other.p, other.yaw);
            return (
              Math.abs(q.right) < roadWidth(check.edge.road) / 2 &&
              q.ahead > -4 &&
              q.ahead < 5 + 3 * other.speed
            );
          };
          if (
            wait >= -1e-6 &&
            (oncoming(ego) ||
              actors.some(
                (other) =>
                  other !== a && other.path !== a.path && oncoming(other),
              ))
          )
            gap = Math.min(gap, wait);
        }
        const stop = controlAt(check);
        if (!stop) continue;
        // Keep the front bumper behind the painted stop bar (0.37 m).
        const remain = d - half - stopMargin;
        // A control behind the nose must not stop a car mid-manoeuvre.
        if (remain < -1e-6) continue;
        if (stop.stop || stop.yield) {
          const rule = priorityRule({
            verified: true,
            signs: [stop.stop ? "206" : "205"],
          });
          // The give-way line is set back from the actual crossing.
          // Look along the priority road before releasing a turning car.
          const approach = a.path[index + 1];
          const exit = a.path[index + 2];
          const seconds =
            approach && motor ? crossingSeconds(a, check, approach, exit) : 2.7;
          const enteringRing = exit?.edge.road.roundabout;
          const crossing = (other: Ego | Mobile) => {
            if (!sources.length || !approach) return false;
            const circuit = open
              ? enteringRing && circuits.get(exit.edge.road)
              : playerOnRing;
            if (enteringRing && circuit)
              return "path" in other
                ? circulatingConflict(other, exit, seconds)
                : circuit(other, exit, seconds);
            return reachesJunction(other, approach, seconds);
          };
          const occupied =
            // Keep a following vehicle out of a tight turning arc until
            // the leader has cleared it, even when they share one route.
            (approach?.turn &&
              crossingTraffic.get(approach.edge.to)?.edge === approach.edge) ||
            crossing(ego) ||
            actors.some(
              (other) =>
                other !== a &&
                other.path !== a.path &&
                ((!enteringRing &&
                  distance(other.p, end(check.edge)) <
                    3 + footprint[other.kind].length / 2) ||
                  crossing(other)) &&
                (other.kind !== "pedestrian" || other.at > 0),
            );
          if (remain <= 0.05 && a.speed === 0) {
            if (rule.rule === "stop") a.stopped.add(check);
            if (approach && !enteringRing)
              a.waiting ??= { since: ego.time, node: approach.edge.to };
          }
          if (
            occupied ||
            (rule.rule === "stop" && !a.stopped.has(check)) ||
            (motor && exitBlocked(a, approach, ego))
          )
            gap = Math.min(gap, Math.max(0, remain));
        } else if (
          cycle.forControl(
            check.edge.to,
            check.edge.road.id,
            check.yaw,
            ego.time,
            check.lane,
          ) !== 2 ||
          (motor && exitBlocked(a, a.path[index + 1], ego))
        )
          gap = Math.min(gap, remain);
      }
      const reach = open ? Math.max(30, a.speed ** 2 / 7 + 15) : 30;
      for (const other of actors) {
        if (other === a) continue;
        // Vehicles from different entries can join the same lane. Path
        // offsets have different origins, so measure the gap in metres.
        if (
          motor &&
          (a.background || other.background) &&
          Math.abs(a.p[0] - other.p[0]) < reach &&
          Math.abs(a.p[1] - other.p[1]) < reach &&
          other.kind !== "pedestrian" &&
          other.kind !== "bicycle" &&
          Math.cos(other.yaw - a.yaw) > 0.7
        ) {
          const q = local(other.p, a.p, a.yaw);
          const extent = projected(footprint[other.kind], other.yaw - a.yaw);
          if (q.ahead > 0 && Math.abs(q.right) < size.width / 2 + extent.side)
            gap = Math.min(gap, q.ahead - half - extent.front - queueGap);
        }
        if (other.path === a.path && other.at > a.at)
          gap = Math.min(
            gap,
            other.at -
              a.at -
              half -
              footprint[other.kind].length / 2 -
              queueGap,
          );
        if (motor && other.kind === "pedestrian" && other.at > 0) {
          const ahead = local(other.p, a.p, a.yaw);
          if (
            ahead.ahead > 0 &&
            Math.abs(ahead.right) < roadWidth(edge.road) / 2 + 1
          )
            gap = Math.min(gap, ahead.ahead - half - 1.9);
        }
        if (motor && other.track && track && Math.abs(Math.sin(a.yaw)) > 0.9) {
          // A queue can continue through either crossing. Wait behind the
          // strip if the rider will reach it before the rear bumper clears.
          const crossing = track.crossings.find(
            (c) => Math.abs(a.p[1] - c.z) <= c.half,
          );
          const toEdge =
            (track.x - a.p[0]) * Math.sign(Math.sin(a.yaw)) -
            track.halfWidth -
            half;
          if (crossing && toEdge >= 0 && toEdge < 25) {
            const rider = local(a.p, other.p, other.yaw).ahead;
            const margin = (footprint.bicycle.length + size.width) / 2 + 0.5;
            const budget =
              (toEdge + size.length + 2 * track.halfWidth) /
                Math.max(3, a.speed) +
              1;
            if (
              rider > -margin &&
              rider < margin + budget * Math.max(other.speed, other.cruise)
            )
              gap = Math.min(gap, Math.max(0, toEdge - 0.55));
          }
        } else if (
          motor &&
          other.kind === "bicycle" &&
          !other.track &&
          leg.turn === 1 &&
          (other.background
            ? passesCorner(other, leg)
            : other.at < leg.end + 3)
        )
          gap = Math.min(gap, leg.end - a.at - half - 1.9);
      }
      const player = local(ego.p, a.p, a.yaw);
      const playerSize = projected(driver, ego.yaw - a.yaw);
      if (
        player.ahead > 0 &&
        Math.abs(player.right) < size.width / 2 + playerSize.side + 0.15 &&
        Math.cos(ego.yaw - a.yaw) > 0.6
      )
        gap = Math.min(gap, player.ahead - half - playerSize.front - queueGap);
      if (gap < 1e-6) gap = 0;
      const deceleration = heavy ? 2.5 : 3.5;
      target = Math.min(target, Math.sqrt(2 * deceleration * gap));
    }
    const before = a.speed;
    a.speed = Math.min(
      target,
      a.speed + (walk ? 5 : motor ? acceleration(a) : 2.6) * dt,
      gap / dt,
    );
    a.braking = a.speed < before || a.speed === 0;
    const last = a.path.at(-1)!.end;
    const rider = a.background && a.kind === "bicycle";
    // A cyclist gets off at the end of the mapped path instead of vanishing.
    const at = Math.min(a.at + a.speed * dt, rider ? last - 0.7 : Infinity);
    if (rider && at === last - 0.7) {
      a.speed = 0;
      if (distance(ego.p, a.p) > 70) return false;
    }
    if (at >= last) return false;
    let p = position(a.path, at);
    // A long chassis spans several path segments during a turn.
    const reach = heavy ? size.length * 0.32 : 0.6;
    const yaw = bearing(
      heavy ? position(a.path, Math.max(at - reach, a.path[0]!.start)) : p,
      position(a.path, Math.min(at + reach, a.path.at(-1)!.end)),
    );
    if (a.bus) {
      const { bus } = a;
      const halt = bus.halt && stops.next(a.path, at + half, bus);
      const aim = halt?.pull ?? 0;
      bus.pull += clamp(aim - bus.pull, -0.08 * a.speed * dt, 0.08 * a.speed * dt);
      p = move(p, yaw, 0, bus.pull);
    }
    // At tight bends a vehicle can sweep into a different lane even when
    // its centre line is clear. Never advance through another vehicle.
    if (
      motor &&
      sources.length &&
      a.speed > 0 &&
      ((ego.speed === 0 && touchesDriver(ego, { p, yaw, kind: a.kind })) ||
        actors.some(
          (other) =>
            other !== a &&
            Math.abs(other.p[0] - p[0]) < 14 &&
            Math.abs(other.p[1] - p[1]) < 14 &&
            overlaps({ p, yaw }, size, other),
        ))
    ) {
      a.speed = 0;
      a.braking = true;
      return true;
    }
    if (motor) {
      const signal = signalling ?? indicatorAt(a.path, at, half);
      if (signal !== a.indicator) a.signalSince = ego.time;
      a.indicator = signal;
    }
    if (a.waiting && a.speed > 0) a.waiting = undefined;
    a.at = at;
    if (open) {
      const { road } = (a.path.find((l) => l.end > at) ?? leg).edge;
      a.way = road.id;
      a.y = open.height(p, road);
      // Cycle paths lie level with the kerb.
      if (rider && open.paved?.(p, road) === false) a.y += 0.13;
    }
    a.p = p;
    a.yaw = yaw;
    return true;
  }
  function gapEvidence(ego: Ego) {
    delete context.visibility;
    delete context.priority;
    delete context.safeGap;
    if (!drill || !focus) return;
    const { incoming, cross, nodeAt, launches } = drill;
    const yaw = bearing(start(incoming), focus);
    const { ahead, right } = local(ego.p, focus, yaw);
    const half = roadWidth(cross[0]!.edge.road) / 2;
    const lane = lanesFor(incoming.road, incoming.reverse).at(-1);
    if (
      ego.currentEdge !== incoming ||
      !lane ||
      Math.abs(right - lane.offset) > lane.width / 3 ||
      Math.cos(yaw - ego.yaw) < 0.98 ||
      ego.indicator ||
      Math.abs(ego.speed) > 0.2 ||
      -ahead < half + CAR_LENGTH / 2 ||
      -ahead > 12
    )
      return;
    context.visibility = context.blocked ? "blocked" : "clear";
    context.priority = context.conflict || context.blocked ? "wait" : "go";
    // Take the lowest acceleration across this short crossing, using an
    // upper bound on exit speed, then allow 2 s for reaction and margin.
    const span = -ahead + half + CAR_LENGTH / 2;
    const exitSpeed = Math.sqrt(2 * driveAcceleration(0) * span);
    const crossingTime =
      2 + Math.sqrt((2 * span) / driveAcceleration(exitSpeed));
    let arrival = launches.length
      ? launches[0]! - ego.time + (nodeAt - 6) / 7
      : Infinity;
    for (const a of actors)
      if (a.path === cross && a.at < nodeAt + 6)
        arrival = Math.min(arrival, (nodeAt - a.at - 6) / a.cruise);
    context.safeGap =
      context.priority === "go" &&
      context.clearSeconds >= 0.5 &&
      arrival > crossingTime;
  }
  function step(dt: number, ego: Ego) {
    priorityEntry = undefined;
    if (dt < 0) return;
    const current = ego.currentEdge;
    if (
      current &&
      ((!generated && scenario) ||
        (options.hazard && !hazard && !context.conflict && ego.speed >= 4) ||
        (!scenario &&
          density &&
          !hasEncounter() &&
          (!lastOrigin || distance(lastOrigin, ego.p) >= 45)))
    )
      populate(ego, current);
    if (current && track) riders(ego, current);
    const atGarden = garden && current === garden.incoming && ego.speed >= 0;
    if (atGarden && lastFront === undefined) {
      if (density && (!priorityCar || !actors.includes(priorityCar))) {
        priorityCar = add(
          ego,
          "car",
          fromCourt(model, garden, 22 + random() * 4),
          0,
          courtTurnSpeed,
        );
        // In heavy traffic a minibus departing down the opposite lane can
        // obscure the approach. Visibility uses its actual pose every tick.
        const away = model.junctions.edge(
          garden.court.road.id,
          garden.court.i,
          false,
        );
        if (
          density === 3 &&
          away &&
          laneWidth(away.road) >= footprint.schoolBus.width + 0.55
        )
          add(ego, "schoolBus", corridor(model, away, 0, 0), 13, 5, 6);
      }
      scheduled = !density || !!priorityCar;
    }
    if (drill && ego.time >= (drill.launches[0] ?? Infinity)) {
      drill.launches.shift();
      const car = add(ego, "car", drill.cross, 0, 7);
      if (car) car.conflict = true;
      else {
        drill = undefined;
        context.known = false;
      }
    }
    crossingTraffic.clear();
    exitQueues.clear();
    if (sources.length) {
      for (const a of actors) {
        const approach = committedApproach(a);
        if (approach) crossingTraffic.set(approach.edge.to, approach);
        const exit = ring && plannedRingExit(a, approach);
        if (exit)
          exitQueues.set(
            exit,
            (exitQueues.get(exit) ?? 0) + footprint[a.kind].length + queueGap,
          );
      }
    }
    if (current && sources.length && ego.time >= nextFill)
      fillNearby(ego, current);
    context.distance = focus ? distance(ego.p, focus) : Infinity;
    context.conflict = context.blocked = false;
    const player: Ego & { y?: number } =
      open && ego.currentRoad
        ? { ...ego, y: open.height(ego.p, ego.currentRoad) }
        : ego;
    const away: Ego = { ...ego, p: elsewhere, currentEdge: undefined };
    for (let i = actors.length - 1; i >= 0; i--) {
      const a = actors[i]!;
      const separate = apart(a, player);
      if (
        (dt > 0 &&
          !driveActor(
            a,
            separate ? away : ego,
            dt,
            open ? actors.filter((o) => !apart(o, a)) : actors,
          )) ||
        distance(ego.p, a.p) > (open ? 320 : a.track ? 200 : 150)
      ) {
        actors.splice(i, 1);
        continue;
      }
      const { ahead, right } = local(a.p, ego.p, ego.yaw);
      if (a.background && ahead < (open ? -210 : -105)) {
        actors.splice(i, 1);
        continue;
      }
      if (a.conflict && focus && distance(a.p, focus) < 26) {
        const q = local(focus, a.p, a.yaw);
        if (q.ahead >= -5) context.conflict = true;
      }
      if (separate) continue;
      const { front, side } = projected(footprint[a.kind], a.yaw - ego.yaw);
      if (
        a !== priorityCar &&
        ahead > 0 &&
        ahead - front < 13 &&
        Math.abs(right) < driver.width / 2 + side + 0.2
      )
        context.blocked = true;
    }
    const danger = actors.find((a) => a.hazard);
    if (
      dt > 0 &&
      hazard &&
      !braked &&
      previousSpeed - ego.speed > 4 * dt &&
      danger
    ) {
      braked = true;
      events.push({
        time: ego.time,
        kind: "brake",
        actor: hazard.actor,
        distance: Math.max(
          0,
          local(danger.p, ego.p, ego.yaw).ahead - CAR_LENGTH / 2,
        ),
        scorable: hazard.scorable,
      });
    }
    previousSpeed = ego.speed;
    // Snapshots contain values only, never graph edges or internal route state.
    visible.length = 0;
    for (const {
      id,
      kind,
      variant,
      at,
      p,
      yaw,
      speed,
      braking,
      indicator,
      signalSince,
      way,
      atStop,
    } of actors)
      visible.push({
        id,
        kind,
        variant,
        at,
        p,
        yaw,
        speed,
        braking,
        indicator,
        signalSince,
        ...(open && { way }),
        ...(atStop && { atStop }),
      });
    context.clearSeconds =
      context.known && !context.conflict && !context.blocked
        ? context.clearSeconds + dt
        : 0;
    gapEvidence(ego);
    if (atGarden) {
      const front = local(
        move(ego.p, ego.yaw, CAR_LENGTH / 2),
        garden.center,
        garden.yaw,
      );
      const result = gardenEvidence(
        garden,
        ego,
        actors,
        priorityCar && actors.includes(priorityCar) ? priorityCar : undefined,
        scheduled,
        context,
      );
      if (
        !pending &&
        lastFront !== undefined &&
        lastFront < -garden.half &&
        front.ahead >= -garden.half &&
        ego.speed > 0 &&
        front.right > 0 &&
        front.right <= roadWidth(garden.incoming.road) / 2 &&
        Math.cos(ego.yaw - garden.yaw) > 0.94
      ) {
        priorityEntry = pending = {
          time: ego.time,
          p: [...ego.p],
          road: garden.incoming.road,
          node: garden.incoming.to,
          ...result,
        };
      }
      lastFront = front.ahead;
    } else if (lastFront !== undefined) {
      lastFront = undefined;
      context.known = false;
      context.clearSeconds = 0;
      delete context.node;
    }
    // Right turns and through traffic share an approach. Keep the evidence
    // from entry but score only the through movement, once the car reaches the far kerb.
    if (pending && garden) {
      const { ahead, right } = local(ego.p, garden.center, garden.yaw);
      if (
        (current !== garden.incoming && current !== garden.through) ||
        ego.speed < 0 ||
        Math.cos(ego.yaw - garden.yaw) < 0.94 ||
        right <= 0 ||
        right > roadWidth(garden.incoming.road) / 2
      ) {
        pending = undefined;
      } else if (
        current === garden.through &&
        ahead >= garden.half
      ) {
        priorityEvents.push(pending);
        pending = undefined;
      }
    }
  }
  return {
    actors: visible,
    events,
    priorityEvents,
    context,
    step,
    get priorityEntry() {
      return priorityEntry;
    },
  };
}
