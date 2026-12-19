import type { approachMap } from "./approaches.ts";
import { CAR_LENGTH } from "./config.ts";
import { cityCycleTrack } from "./cityPaths.ts";
import {
  courtTurnSpeed,
  gardenEvidence,
  gardenSite,
  type GardenSite,
} from "./gardenPriority.ts";
import { driveAcceleration } from "./drivingSession.ts";
import type { ControlGroups, Facility } from "./controlGroups.ts";
import {
  laneConnections,
  lanesFor,
  roadWidth,
  sidePaths,
  laneShift,
  laneWidth,
} from "./lanes.ts";
import { priorityRule, roadLimit } from "./roadRules.ts";
import {
  inActivationRange,
  motorLimit,
  trafficSources,
} from "./localTraffic.ts";
import {
  bearing,
  clamp,
  distance,
  local,
  move,
  type Point,
  type Road,
} from "./roads.ts";
import type { DirectedEdge as Edge } from "./routing.ts";
import type { Scenario } from "./scenario.ts";
import type { SignalCycle } from "./signalCycle.ts";
import {
  driver,
  footprint,
  overlaps,
  projected,
  touchesDriver,
  type TrafficKind,
} from "./trafficFootprint.ts";
import type { TimingFrame } from "./timing.ts";

type Model = ReturnType<typeof approachMap>;
type Options = {
  seed: number;
  density: number;
  speedLimit?: number;
  hazard?: boolean;
  scenario?: Scenario;
};
type Ego = {
  p: Point;
  yaw: number;
  speed: number;
  time: number;
  indicator?: number;
  currentEdge?: Edge;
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
};
export type TrafficEvent = {
  time: number;
  kind: "hazard" | "collision" | "brake";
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
type Leg = {
  edge: Edge;
  a: Point;
  yaw: number;
  lane: number;
  offset: number;
  start: number;
  end: number;
  turn: number;
};
type Mobile = Actor & {
  path: Leg[];
  cruise: number;
  depart: number;
  stopped: Set<number>;
  crossing?: Facility;
  hazard?: boolean;
  conflict?: boolean;
  track?: boolean;
  background?: boolean;
  hit?: boolean;
};
// Bias ordinary traffic towards passenger cars. These are simulation
// weights, independent of the street, signal timing and route selection.
function vehicleKind(roll: number) {
  if (roll < 0.76) return "car";
  if (roll < 0.88) return "truck";
  if (roll < 0.96) return "bus";
  return "schoolBus";
}
const queueGap = 1.8;
const start = (e: Edge) => e.road.points[e.i + Number(e.reverse)]!;
const end = (e: Edge) => e.road.points[e.i + Number(!e.reverse)]!;
const length = (e: Edge) => distance(start(e), end(e));

// Follow a short connected corridor, never a straight extrapolation across a
// missing road. Each handoff must be allowed by the same graph as the driver.
function corridor(
  model: Model,
  first: Edge,
  at: number,
  lane: number,
  background = false,
) {
  const path: Leg[] = [];
  const seen = new Set<Edge>();
  let edge: Edge | undefined = first;
  let metres = -at;
  while (edge && metres < (background ? 320 : 125) && !seen.has(edge)) {
    seen.add(edge);
    const e: Edge = edge;
    const strip = lanesFor(e.road, e.reverse)[lane];
    if (!strip || !length(e) || model.unresolved.has(e.road.id)) break;
    const leg: Leg = {
      edge: e,
      a: start(e),
      yaw: bearing(start(e), end(e)),
      lane,
      offset: strip.offset,
      start: metres,
      end: metres + length(e),
      turn: 0,
    };
    path.push(leg);
    metres = leg.end;
    edge = undefined;
    const choices = model.graph.successors(e).flatMap((next) => {
      const mapping = laneConnections(model.junctions, e, next).find(
        (m) => m.from === lane,
      );
      return mapping
        ? [{ next, mapping, movement: model.junctions.movement(e, next) }]
        : [];
    });
    const choice =
      (background
        ? choices.find((c) => c.movement === "ring-exit")
        : undefined) ??
      choices.find((c) => c.next.road === e.road) ??
      choices.find((c) =>
        ["straight", "ring-stay", "bend"].includes(c.movement),
      ) ??
      choices[0];
    if (!choice) break;
    leg.turn =
      choice.movement === "right" ? 1 : choice.movement === "left" ? -1 : 0;
    lane = choice.mapping.to;
    edge = choice.next;
  }
  return path;
}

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

function position(path: Leg[], at: number) {
  const i = path.findIndex((l) => l.end >= at);
  const leg = path[i < 0 ? path.length - 1 : i]!;
  const progress = (at - leg.start) / (leg.end - leg.start);
  const p = move(
    leg.a,
    leg.yaw,
    at - leg.start,
    leg.offset + laneShift(leg.edge, progress),
  );
  const next = path[i + 1];
  if (i >= 0 && next && at > leg.end - 4) {
    const target = move(
      next.a,
      next.yaw,
      0,
      next.offset + laneShift(next.edge, 0),
    );
    const from = move(
      leg.a,
      leg.yaw,
      leg.end - leg.start,
      leg.offset + laneShift(leg.edge, 1),
    );
    const t = 1 - (leg.end - at) / Math.min(4, leg.end - leg.start);
    p[0] += (target[0] - from[0]) * t;
    p[1] += (target[1] - from[1]) * t;
  }
  return p;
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
  let nextFill = 0;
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
    speed: number,
    delay = 0,
  ) {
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
    const actor: Mobile = {
      id: ++serial,
      kind,
      variant: Math.floor(random() * 65536),
      path,
      at,
      p,
      yaw: path.find((l) => l.end > at)!.yaw,
      speed: 0,
      cruise: speed,
      depart: ego.time + delay,
      stopped: new Set(),
      indicator: 0,
      braking: false,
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

  function fillNearby(ego: Ego, current: Edge) {
    const initial = nextFill === 0;
    nextFill = ego.time + 0.5;
    const busy =
      controls.groups.some((g) => distance(g.point, ego.p) < 52) ||
      ring?.points.some((p) => distance(p, ego.p) < 52);
    const target = busy ? (density === 3 ? 25 : 20) : [0, 8, 12, 15][density]!;
    let remaining = target - motorCount();
    for (const source of sources) {
      if (remaining <= 0) break;
      const { edge, lane, at, p } = source;
      if (ego.time < source.ready || !inActivationRange(p, ego, initial))
        continue;
      // The starting lane already has its own queue. Leave room both
      // upstream and downstream when reusing an entry in moving traffic.
      if (initial && current === edge && local(p, ego.p, ego.yaw).ahead > 0)
        continue;
      if (actors.some((a) => distance(p, a.p) < 9)) continue;
      const path = corridor(model, edge, at, lane, true);
      if (!path.length || path.at(-1)!.end < 60) continue;
      const car = add(ego, "car", path, 0, 5 + random() * 3);
      if (!car) continue;
      car.background = true;
      if (!initial) car.speed = car.cruise;
      source.ready = ego.time + 12;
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

  function populate(ego: Ego, edge: Edge) {
    const at = clamp(
      local(ego.p, start(edge), bearing(start(edge), end(edge))).ahead,
      0,
      length(edge),
    );
    const lane = lanesFor(edge.road, edge.reverse).length - 1;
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
        lanesFor(first.road, first.reverse).length - 1,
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
    if (turn && density >= 2 && !cross) {
      // Only pair this unsignalised conflict with a mapped straight cycle
      // lane on both sides. A motor turn phase cannot release a cyclist.
      const side = (e: Edge) =>
        sidePaths(e.road).find(
          (s) =>
            s.kind === "cycleway" && (e.reverse ? -s.offset : s.offset) > 0,
        );
      const before = path.slice(0, path.indexOf(turn) + 1);
      const straight = model.graph
        .successors(turn.edge)
        .find(
          (e) =>
            model.junctions.movement(turn.edge, e) === "straight" &&
            length(e) >= 7 &&
            side(e) &&
            !e.road.controls?.some((c) => c.node === e.to) &&
            !model.unresolved.has(e.road.id),
        );
      if (
        straight &&
        before.every(
          (l) =>
            side(l.edge) &&
            !l.edge.road.controls?.some((c) => c.node === l.edge.to),
        )
      ) {
        const bikePath = before.map((l) => ({
          ...l,
          offset: Math.abs(side(l.edge)!.offset),
          turn: 0,
        }));
        bikePath.push({
          edge: straight,
          a: start(straight),
          yaw: bearing(start(straight), end(straight)),
          offset: Math.abs(side(straight)!.offset),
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
    let large = false;
    for (let i = 0; i < density; i++) {
      let kind: TrafficKind = large ? "car" : vehicleKind(random());
      const size = footprint[kind];
      if (
        kind !== "car" &&
        (rear + size.length + queueGap >= room ||
          path.some(
            ({ edge }) =>
              edge.road.roundabout ||
              edge.road.kind === "living_street" ||
              laneWidth(edge.road) < size.width + 0.55,
          ))
      )
        kind = "car";
      const nose = rear + footprint[kind].length;
      if (nose + queueGap >= room) break;
      const vehicle = add(ego, kind, path, (rear + nose) / 2, 5 + random() * 3);
      if (vehicle && kind !== "car") large = true;
      rear = nose + 4 + random() * 3;
    }
  }
  function driveActor(a: Mobile, ego: Ego, dt: number) {
    const leg = a.path.find((l) => l.end > a.at);
    if (!leg) return false;
    const { edge } = leg;
    const walk = a.kind === "pedestrian";
    const motor = !walk && a.kind !== "bicycle";
    const size = footprint[a.kind];
    const half = size.length / 2;
    const heavy = motor && a.kind !== "car";
    let target = ego.time < a.depart ? 0 : a.cruise;
    let gap = Infinity;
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
      const limit = roadLimit(edge.road, edge.reverse).limit ?? 30;
      target = Math.min(
        target,
        limit / 3.6,
        (options.speedLimit ?? Infinity) / 3.6,
      );
      if (leg.turn) target = Math.min(target, 4);
      a.indicator = leg.end - a.at - half < 18 ? leg.turn : 0;
      for (const check of a.path) {
        const d = check.end - a.at;
        if (d <= 0 || d - half > 30) continue;
        const stop = check.edge.road.controls?.find(
          (c) => c.node === check.edge.to && c.reverse === check.edge.reverse,
        );
        if (!stop) continue;
        // Keep the front bumper behind the painted stop bar (0.37 m).
        const remain = d - half - 0.55;
        if (stop.stop || stop.yield) {
          const rule = priorityRule({
            verified: true,
            signs: [stop.stop ? "206" : "205"],
          });
          // The give-way line is set back from the actual crossing.
          // Look along the priority road before releasing a turning car.
          const approach = a.path[a.path.indexOf(check) + 1];
          const center = approach && end(approach.edge);
          const crossing = (other: Ego | Actor) => {
            if (!center || Math.cos(other.yaw - check.yaw) > 0.8) return false;
            const q = local(center, other.p, other.yaw);
            return (
              Math.abs(q.right) < 6 &&
              q.ahead > -5 &&
              q.ahead < 6 + 2.7 * other.speed
            );
          };
          const occupied =
            (sources.length && crossing(ego)) ||
            actors.some(
              (other) =>
                other !== a &&
                other.path !== a.path &&
                (distance(other.p, end(check.edge)) <
                  3 + footprint[other.kind].length / 2 ||
                  ((a.background || other.background) && crossing(other))) &&
                (other.kind !== "pedestrian" || other.at > 0),
            );
          if (rule.rule === "stop" && remain <= 0.05 && a.speed === 0)
            a.stopped.add(check.edge.to);
          if (
            occupied ||
            (rule.rule === "stop" && !a.stopped.has(check.edge.to))
          )
            gap = Math.min(gap, Math.max(0, remain));
        } else if (
          remain >= -1e-6 &&
          cycle.forControl(
            check.edge.to,
            check.edge.road.id,
            check.yaw,
            ego.time,
            check.lane,
          ) !== 2
        )
          gap = Math.min(gap, remain);
      }
      for (const other of actors) {
        if (other === a) continue;
        // Vehicles from different entries can join the same lane. Path
        // offsets have different origins, so measure the gap in metres.
        if (
          motor &&
          (a.background || other.background) &&
          Math.abs(a.p[0] - other.p[0]) < 30 &&
          Math.abs(a.p[1] - other.p[1]) < 30 &&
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
          other.at < leg.end + 3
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
      a.speed + (walk ? 5 : heavy ? 1.6 : 2.6) * dt,
      gap / dt,
    );
    a.braking = a.speed < before || a.speed === 0;
    const at = a.at + a.speed * dt;
    if (at >= a.path.at(-1)!.end) return false;
    const p = position(a.path, at);
    // A long chassis spans several path segments during a turn.
    const reach = heavy ? size.length * 0.32 : 0.6;
    const yaw = bearing(
      heavy ? position(a.path, Math.max(at - reach, a.path[0]!.start)) : p,
      position(a.path, Math.min(at + reach, a.path.at(-1)!.end)),
    );
    // At tight bends a vehicle can sweep into a different lane even when
    // its centre line is clear. Never advance through another vehicle.
    if (
      motor &&
      sources.length &&
      a.speed > 0 &&
      actors.some(
        (other) =>
          other !== a &&
          Math.abs(other.p[0] - p[0]) < 14 &&
          Math.abs(other.p[1] - p[1]) < 14 &&
          overlaps({ p, yaw }, size, other),
      )
    ) {
      a.speed = 0;
      a.braking = true;
      return true;
    }
    a.at = at;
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
      -ahead > 12 ||
      events.some((e) => e.kind === "collision")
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
    if (current && sources.length && ego.time >= nextFill)
      fillNearby(ego, current);
    context.distance = focus ? distance(ego.p, focus) : Infinity;
    context.conflict = context.blocked = false;
    for (let i = actors.length - 1; i >= 0; i--) {
      const a = actors[i]!;
      if (
        (dt > 0 && !driveActor(a, ego, dt)) ||
        distance(ego.p, a.p) > (a.track ? 200 : 150)
      ) {
        actors.splice(i, 1);
        continue;
      }
      const { ahead, right } = local(a.p, ego.p, ego.yaw);
      if (a.background && ahead < -105) {
        actors.splice(i, 1);
        continue;
      }
      if (a.conflict && focus && distance(a.p, focus) < 26) {
        const q = local(focus, a.p, a.yaw);
        if (q.ahead >= -5) context.conflict = true;
      }
      const { front, side } = projected(footprint[a.kind], a.yaw - ego.yaw);
      if (
        a !== priorityCar &&
        ahead > 0 &&
        ahead - front < 13 &&
        Math.abs(right) < driver.width / 2 + side + 0.2
      )
        context.blocked = true;
      if (!a.hit && touchesDriver(ego, a)) {
        a.hit = true;
        events.push({
          time: ego.time,
          kind: "collision",
          distance: 0,
          actor: a.id,
          scorable: !!a.hazard && !!hazard?.scorable,
        });
      }
    }
    const danger = actors.find((a) => a.hazard && !a.hit);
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
    // from entry but score only the through movement, including a terminal
    // collision with the incoming car before the far kerb is reached.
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
        (current === garden.through && ahead >= garden.half) ||
        priorityCar?.hit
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
