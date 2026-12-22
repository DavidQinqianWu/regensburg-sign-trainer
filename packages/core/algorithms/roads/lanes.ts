import type { Point, Road, SidePath, LaneProfile, Tags } from "../../data/roads.ts";
import type { DirectedEdge } from "./routing.ts";
import type { buildJunctions } from "./junctions.ts";
import { bearing, clamp, distance, move } from "./geometry.ts";

export const defaultLaneWidth = 3.35;
export const roadWidth = (road: Road) =>
  road.profile?.width ?? defaultLaneWidth * road.lanes;
export const laneWidth = (road: Road) => roadWidth(road) / road.lanes;
export function segmentWidth(road: Road, index: number, fraction: number) {
  const width = roadWidth(road);
  const end = road.profile?.endWidth;
  return end !== undefined && index === road.points.length - 2
    ? width + (end - width) * Math.max(0, Math.min(1, fraction))
    : width;
}
// Lane offsets are measured in the direction of travel from the segment
// centre. Follow the moving outer edge through a change in width.
export function taperShift(edge: DirectedEdge, progress: number) {
  return (
    (segmentWidth(edge.road, edge.i, edge.reverse ? 1 - progress : progress) -
      roadWidth(edge.road)) /
    2
  );
}
// Both directions swing out around a refuge island. The carriageway is
// widest beside the island and back to normal after some 25 m.
const swing = 25;
export function refugeShift(road: Road, p: Point) {
  let shift = 0;
  for (const r of road.refuges ?? []) {
    const t = clamp((swing - distance(p, r.p)) / (swing - 5), 0, 1);
    shift = Math.max(shift, r.shift * t * t * (3 - 2 * t));
  }
  return shift;
}
export function laneShift(edge: DirectedEdge, progress: number) {
  const { road, i, reverse } = edge;
  const taper = taperShift(edge, progress);
  if (!road.refuges) return taper;
  const from = road.points[i + Number(reverse)]!,
    to = road.points[i + Number(!reverse)]!;
  const p = move(from, bearing(from, to), distance(from, to) * progress);
  return taper + refugeShift(road, p);
}
export const sidePaths = (road: Road) => road.profile?.sides ?? [];

function count(tag?: string) {
  return tag && /^([1-9]|1\d)$/.test(tag) ? Number(tag) : undefined;
}

export function metres(tag?: string) {
  const match = tag?.trim().match(/^(\d+(?:[.,]\d+)?)\s*m?$/);
  const n = Number(match?.[1]?.replace(",", "."));
  return n > 0 && n <= 50 ? n : undefined;
}

// Only draw facilities explicitly attached to a side. "separate" paths
// require their own geometry and shared road space adds no physical lane.
function roadside(
  tags: Tags,
  width: number,
  reversed: boolean,
  single: boolean,
) {
  const sides: SidePath[] = [];
  for (const side of ["left", "right"]) {
    const sign = (side === "left" ? -1 : 1) * (reversed ? -1 : 1);
    let offset = width / 2;
    const add = (kind: SidePath["kind"], w: number) => {
      sides.push({ kind, width: w, offset: sign * (offset + w / 2) });
      offset += w;
    };
    const cycle =
      tags["cycleway:" + side] ??
      tags["cycleway:both"] ??
      (!single || sign > 0 ? tags.cycleway : undefined);
    if (cycle === "lane" || cycle === "track")
      add(
        "cycleway",
        metres(tags["cycleway:" + side + ":width"] ?? tags["cycleway:width"]) ??
          1.65,
      );
    const walk =
      tags["sidewalk:" + side] ?? tags["sidewalk:both"] ?? tags.sidewalk;
    if (walk === "yes" || walk === "both" || walk === side)
      add(
        "sidewalk",
        metres(tags["sidewalk:" + side + ":width"] ?? tags["sidewalk:width"]) ??
          1.8,
      );
  }
  return sides.length ? sides : undefined;
}

// Directions refer to normalized storage. In particular an OSM -1 way
// has already had its points reversed. Each arrow list is in travel order.
export function parseLanes(tags: Tags) {
  const reversed = tags.oneway === "-1";
  const single =
    reversed ||
    ["yes", "true", "1"].includes(tags.oneway ?? "") ||
    ((tags.junction === "roundabout" || tags.highway === "motorway") &&
      !["no", "false", "0"].includes(tags.oneway ?? ""));
  const f = reversed ? "backward" : "forward";
  const b = reversed ? "forward" : "backward";
  const turn = (
    tags["turn:lanes:" + f] ?? (single ? tags["turn:lanes"] : undefined)
  )?.split("|");
  const back = single ? undefined : tags["turn:lanes:" + b]?.split("|");
  const total = count(tags.lanes),
    forwardTag = count(tags["lanes:" + f]),
    backTag = single ? undefined : count(tags["lanes:" + b]);
  const a = forwardTag ?? turn?.length;
  const z = backTag ?? back?.length;
  const measured = metres(tags.width);
  const fallback =
    single || tags.highway === "service" || (measured && measured < 4) ? 1 : 2;
  const lanes =
    total ?? (a || z ? (a ?? 1) + (single ? 0 : (z ?? 1)) : fallback);
  const shared = !single && lanes === 1;
  const forward =
    single || shared
      ? lanes
      : Math.max(
          1,
          Math.min(lanes - 1, a ?? (z ? lanes - z : Math.ceil(lanes / 2))),
        );
  const directional = !!(forwardTag || backTag);
  const width = measured ?? lanes * defaultLaneWidth;
  const profile: LaneProfile = {
    countSource: total
      ? "lanes"
      : directional
        ? "directional"
        : a || z
          ? "turns"
          : "default",
    directionSource: single
      ? "oneway"
      : shared
        ? "shared"
        : directional
          ? "directional"
          : a || z
            ? "turns"
            : "default",
    widthSource: measured ? "width" : "default",
    width,
    sides: roadside(tags, width, reversed, single),
  };
  const marked =
    tags.lane_markings === "yes" ||
    (tags.lane_markings !== "no" &&
      (!["residential", "living_street", "service", "pedestrian"].includes(
        tags.highway ?? "",
      ) ||
        lanes > 2));
  return { lanes, forward, turn, back, marked, profile };
}

export function lanesFor(road: Road, reverse = false) {
  const count = reverse
    ? road.profile?.directionSource === "shared"
      ? 1
      : road.lanes - road.forward
    : road.forward;
  const width = laneWidth(road);
  const arrows = reverse ? road.back : road.turn;
  const buses = road.busLanes?.[reverse ? "backward" : "forward"];
  return Array.from({ length: count }, (_, index) => ({
    index,
    width,
    offset: roadWidth(road) / 2 - width * (count - index - 0.5),
    turns:
      arrows?.length === count
        ? (arrows[index] ?? "").split(";").filter((t) => t && t !== "none")
        : [],
    ...(buses?.includes(index) && { bus: true }),
  }));
}
// The lanes an ordinary car may use.
export function carLanes(road: Road, reverse = false) {
  const lanes = lanesFor(road, reverse);
  const open = lanes.filter((l) => !l.bus);
  return open.length ? open : lanes;
}

// Candidates for guiding a manoeuvre. A lane arrow constrains the exit,
// but the receiving lane remains a geometric estimate without a lane relation.
export function laneConnections(
  junctions: ReturnType<typeof buildJunctions>,
  incoming: DirectedEdge,
  outgoing: DirectedEdge,
) {
  const move = junctions.movement(incoming, outgoing);
  if (move === "unknown") return [];
  const target = carLanes(outgoing.road, outgoing.reverse);
  if (!target.length) return [];
  // Intermediate shape / control nodes don't consume a turn-only arrow.
  if (
    incoming.road === outgoing.road &&
    incoming.reverse === outgoing.reverse
  ) {
    // The disappearing inner lane joins the outside lane at the start
    // of the painted taper. Never extend it into opposing traffic.
    const merge =
      !outgoing.reverse &&
      outgoing.road.profile?.endWidth !== undefined &&
      outgoing.i === outgoing.road.points.length - 2;
    return target.map(({ index }) => ({
      from: index,
      to: merge ? target.at(-1)!.index : index,
      source: "inferred" as const,
    }));
  }
  const action =
    move === "straight" ? "through" : move === "motorway-exit" ? "right" : move;
  const constrained = ["left", "right", "through"].includes(action);
  const approach = carLanes(incoming.road, incoming.reverse);
  const source = approach.filter(
    (lane) =>
      !constrained ||
      !lane.turns.length ||
      lane.turns.some(
        (t) =>
          t === action || t === "slight_" + action || t === "sharp_" + action,
      ),
  );
  return source.map((lane, i) => ({
    from: lane.index,
    to: target[
      Math.min(
        target.length - 1,
        action === "right"
          ? Math.max(0, target.length - source.length + i)
          : action === "left"
            ? i
            : action === "through" && target.length === approach.length
              ? approach.indexOf(lane)
              : Math.floor(((i + 0.5) * target.length) / source.length),
      )
    ]!.index,
    source:
      constrained && lane.turns.length
        ? ("arrow" as const)
        : ("inferred" as const),
  }));
}

// A mapped crossing can be signalised, unmarked or simply unspecified.
export function isZebra(tags: Tags) {
  const markings = tags["crossing:markings"];
  if (
    markings === "no" ||
    ["informal", "unmarked"].includes(tags.crossing ?? "")
  )
    return false;
  return (
    !!markings?.split(";").includes("zebra") ||
    tags.crossing === "zebra" ||
    tags.crossing_ref === "zebra"
  );
}

export function pathType(tags: Tags) {
  const cycling = tags.highway === "cycleway" || tags.bicycle === "designated";
  const walking = tags.highway === "footway" || tags.foot === "designated";
  if (cycling && walking) return "shared";
  if (cycling) return "cycleway";
  if (walking) return "sidewalk";
}
