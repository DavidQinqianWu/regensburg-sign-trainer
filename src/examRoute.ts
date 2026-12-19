import type { approachMap } from "./approaches.ts";
import { laneConnections, roadWidth } from "./lanes.ts";
import { bearing, clamp, distance, local, type Point } from "./roads.ts";
import type { DirectedEdge } from "./routing.ts";
import { isExamEligible, type ValidationReport } from "./validation.ts";

type Model = ReturnType<typeof approachMap>;
type Edge = DirectedEdge;
export type ExamRoute = {
  id: string;
  title: string;
  start: { way: number; segment: number; reverse: boolean; at: number };
  path: Edge[];
  metres: number;
};
export type ExamStep = {
  instruction: string;
  finished: boolean;
  rerouted: boolean;
  offRoute: boolean;
  remaining: number;
  index: number;
};

const lengthOf = (e: Edge) =>
  distance(e.road.points[e.i]!, e.road.points[e.i + 1]!);
const eligible = (report: ValidationReport, path: Edge[]) =>
  isExamEligible(report, [...new Set(path.map((e) => e.road.id))]);
const allowedTurn = (model: Model, from: Edge, to: Edge) =>
  laneConnections(model.junctions, from, to).length > 0;
function validatePath(model: Model, report: ValidationReport, path: Edge[]) {
  return (
    eligible(report, path) &&
    path.every(
      (e, i) =>
        model.junctions.edge(e.road.id, e.i, e.reverse) === e &&
        (i === 0 ||
          (model.graph.successors(path[i - 1]!).includes(e) &&
            allowedTurn(model, path[i - 1]!, e))),
    )
  );
}

// Keep the audited pilot as a fixed prefix, then follow connected, permitted
// lanes. Short routes are preferable to padding a route with uncertain roads.
export function examRoutes(
  model: Model,
  report: ValidationReport,
  seed = 0,
): ExamRoute[] {
  const routes: ExamRoute[] = [];
  const allowed = new Set(report.eligibleWays);
  for (const pilot of report.pilots) {
    if (!pilot.passed || !isExamEligible(report, pilot.wayIds)) continue;
    const steps = pilot.replay.map((s) =>
      model.junctions.edge(s.way, s.segment, s.reverse),
    );
    if (
      !steps.every((e): e is Edge => !!e) ||
      !validatePath(model, report, steps)
    )
      continue;
    const first = steps[0]!;
    if (pilot.at < 0 || pilot.at > lengthOf(first)) continue;
    const path = [...steps];
    const visited = new Set([first.from, ...path.map((e) => e.to)]);
    let metres =
      path.reduce((sum, e) => sum + lengthOf(e), 0) -
      (first.reverse ? lengthOf(first) - pilot.at : pilot.at);
    let state = (seed | 0) ^ first.road.id;
    while (metres < 400) {
      const current = path.at(-1)!;
      const options = model.graph
        .successors(current)
        .filter(
          (next) =>
            allowed.has(next.road.id) &&
            !visited.has(next.to) &&
            next.road.kind !== "service" &&
            !next.road.roundabout &&
            allowedTurn(model, current, next),
        );
      if (!options.length) break;
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const next = options[Math.floor((state / 4294967296) * options.length)]!;
      path.push(next);
      metres += lengthOf(next);
      visited.add(next.to);
    }
    if (!eligible(report, path)) continue;
    routes.push({
      id: String(first.road.id),
      title: pilot.title,
      start: { ...pilot.replay[0]!, at: pilot.at },
      path,
      metres,
    });
  }
  return routes;
}

// Search over directed edges so incoming-way restrictions survive a reroute.
// Bound the search to avoid a whole-city graph walk on a missed turn.
function detour(
  model: Model,
  report: ValidationReport,
  start: Edge,
  goal: Edge,
): Edge[] | undefined {
  const allowed = new Set(report.eligibleWays);
  if (!allowed.has(start.road.id)) return;
  const previous = new Map<Edge, Edge | undefined>([[start, undefined]]);
  const queue = [start];
  for (let i = 0; i < queue.length && i < 3000; i++) {
    const edge = queue[i]!;
    if (edge === goal) {
      const path: Edge[] = [];
      for (let e: Edge | undefined = goal; e; e = previous.get(e)) path.push(e);
      path.reverse();
      if (validatePath(model, report, path)) return path;
      return;
    }
    for (const next of model.graph.successors(edge)) {
      if (
        previous.has(next) ||
        !allowed.has(next.road.id) ||
        !allowedTurn(model, edge, next)
      )
        continue;
      previous.set(next, edge);
      queue.push(next);
    }
  }
}

const follow = "Folgen Sie dem Straßenverlauf.";
function instructions(model: Model, path: Edge[]) {
  const steps: { index: number; text: string }[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const from = path[i]!,
      to = path[i + 1]!;
    const move = model.junctions.movement(from, to);
    let text: string | undefined;
    if (move === "left" || move === "right")
      text =
        "Biegen Sie an der nächsten Kreuzung " +
        (move === "left" ? "links" : "rechts") +
        " ab.";
    if (move === "straight" && model.graph.successors(from).length > 1)
      text = "Fahren Sie geradeaus.";
    if (move === "motorway-exit") text = "Nehmen Sie die nächste Ausfahrt.";
    if (move === "motorway-entry") text = "Fahren Sie auf die Autobahn.";
    if (move === "ring-entry") {
      const j = model.junctions.at(from.road.id, from.i, from.reverse);
      const target = path.slice(i + 1).find((e) => !e.road.roundabout);
      const n = j
        ? model.branches(j).findIndex((b) => b.edge === target) + 1
        : 0;
      if (n > 0) text = "Nehmen Sie im Kreisverkehr die " + n + ". Ausfahrt.";
    }
    if (move === "ring-stay" && steps.at(-1)?.text.includes("Kreisverkehr"))
      text = steps.at(-1)?.text;
    if (move === "ring-exit") text = "Verlassen Sie jetzt den Kreisverkehr.";
    if (text) steps.push({ index: i, text });
  }
  return steps;
}

export function createExamNavigator(
  model: Model,
  report: ValidationReport,
  route: ExamRoute,
) {
  if (!validatePath(model, report, route.path))
    throw Error("Exam route is not eligible");
  let path = route.path;
  let cues = instructions(model, path);
  let index = 0,
    finished = false,
    offRoute = false;
  let missed: Edge | undefined;
  let instruction = follow;
  let remaining = route.metres;
  function update(edge: Edge | undefined, p: Point): ExamStep {
    let rerouted = false;
    const result = () => ({
      instruction,
      finished,
      rerouted,
      offRoute,
      remaining,
      index,
    });
    if (!edge || finished) return result();
    const found = path.indexOf(edge, index);
    if (found < 0) {
      // The road matcher can briefly prefer the wider intersecting way.
      // Wait until the car actually leaves the route's overlapping pavement.
      const overlap = path.slice(index, index + 3).some((expected) => {
        if (expected.road === edge.road && expected.reverse !== edge.reverse)
          return false;
        const a = expected.road.points[expected.i]!;
        const b = expected.road.points[expected.i + 1]!;
        const { ahead, right } = local(p, a, bearing(a, b));
        return (
          ahead >= -1 &&
          ahead <= lengthOf(expected) + 1 &&
          Math.abs(right) <= roadWidth(expected.road) / 2 + 0.45
        );
      });
      if (overlap) return result();
      if (missed === edge) return result();
      missed = edge;
      const alternate = detour(model, report, edge, path.at(-1)!);
      if (!alternate) {
        offRoute = true;
        instruction =
          "Abseits der Prüfungsstrecke. Keine geprüfte Route verfügbar.";
        return result();
      }
      path = alternate;
      cues = instructions(model, path);
      index = 0;
      rerouted = true;
    } else index = found;
    missed = undefined;
    offRoute = false;
    const a = edge.road.points[edge.i + Number(edge.reverse)]!;
    const b = edge.road.points[edge.i + Number(!edge.reverse)]!;
    const along = clamp(local(p, a, bearing(a, b)).ahead, 0, lengthOf(edge));
    remaining = lengthOf(edge) - along;
    let cueDistance = remaining;
    const cue = cues.find((c) => c.index >= index);
    for (let i = index + 1; i < path.length; i++) {
      remaining += lengthOf(path[i]!);
      if (cue && i <= cue.index) cueDistance = remaining;
    }
    finished =
      index === path.length - 1 &&
      remaining <= Math.min(3, lengthOf(edge) * 0.5);
    const range = edge.road.kind === "motorway" ? 180 : 75;
    instruction = finished
      ? "Sie haben das Ziel erreicht."
      : cue && cueDistance <= range
        ? cue.text
        : follow;
    return result();
  }
  return {
    update,
    get path() {
      return path;
    },
  };
}

export type ExamNavigator = ReturnType<typeof createExamNavigator>;

// Prefer the displayed text when the device offers no local German voice.
export function speakInstruction(text: string) {
  if (
    typeof speechSynthesis === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined"
  )
    return false;
  const voice = speechSynthesis
    .getVoices()
    .find((v) => v.localService && /^de(-|_|$)/i.test(v.lang));
  if (!voice) return false;
  const message = new SpeechSynthesisUtterance(text);
  message.lang = voice.lang;
  message.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(message);
  return true;
}
export function stopInstruction() {
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}
