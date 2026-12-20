import { CAR_LENGTH } from "../../config.ts";
import { laneWidth, roadWidth } from "../roads/lanes.ts";
import { distance, local } from "../roads/geometry.ts";
import type { Network } from "../roads/network.ts";
import type { Point, Road } from "../../data/roads.ts";
import type { DirectedEdge } from "../roads/routing.ts";
import { barClearance, solidLength } from "../../practice/practiceSurface.ts";
import { driver } from "../traffic/trafficFootprint.ts";

type Position = { right: number; median: number };

// Only the fictional city has audited, painted boundaries. The midpoint
// between two directions moves across the closing lane in the taper.
export function createLaneDiscipline(net: Network) {
  let previous: Road | undefined;
  let reverse = false;
  let medianSide = 0,
    dividerSide = 0;
  let run:
    | { issue: string; start: Point; offset: number; reported: boolean }
    | undefined;
  return (
    edge: DirectedEdge | undefined,
    pos: Position | undefined,
    p: Point,
    speed: number,
  ) => {
    const road = edge?.road;
    if (
      !edge ||
      !road ||
      !pos ||
      speed < 0 ||
      !road.marked ||
      road.lanes <= road.forward ||
      net.junctions.some((node) => distance(p, node) < 8)
    ) {
      previous = undefined;
      run = undefined;
      return;
    }
    if (previous !== road || edge.reverse !== reverse) {
      // Carry a failed merge through the seam onto the narrower section.
      if (
        run?.issue !== "merge" ||
        edge.reverse ||
        !previous ||
        distance(previous.points.at(-1)!, road.points[0]!) > 0.01
      )
        run = undefined;
      previous = road;
      reverse = edge.reverse;
      medianSide = dividerSide = 0;
    }
    if (!speed) return;

    const width = laneWidth(road),
      half = roadWidth(road) / 2;
    const count = reverse ? road.lanes - road.forward : road.forward;
    const taper =
      !reverse &&
      road.profile?.endWidth !== undefined &&
      edge.i === road.points.length - 2;
    const { median } = pos;
    const divider = pos.right - (half - width);
    let solidMedian = road.lanes === 3,
      solidDivider = false;
    if (solidMedian) {
      for (const c of net.controls) {
        if (c.road !== road) continue;
        const metres = -local(p, c.point, c.yaw).ahead;
        if (metres < barClearance) solidMedian = false;
        if (c.lanes > 1 && metres <= solidLength) solidDivider = true;
      }
    }
    solidDivider &&= solidMedian && count > 1;
    // Keep the side across a few centimetres of jitter on the paint.
    const side = (value: number, last: number) =>
      Math.abs(value) <= 0.18 ? last : Math.sign(value);
    const nextMedian = solidMedian ? side(median, medianSide) : 0;
    const nextDivider = solidDivider ? side(divider, dividerSide) : 0;
    const crossedMedian = medianSide * nextMedian < 0;
    const crossedDivider = dividerSide * nextDivider < 0;
    medianSide = nextMedian;
    dividerSide = nextDivider;

    // Short corrections and normal lane changes do not count as sustained
    // straddling. A continuous incursion only produces one finding.
    let issue = "";
    if (median < -0.18)
      issue = taper || run?.issue === "merge" ? "merge" : "opposing";
    else if (
      Math.abs(median) < 0.35 ||
      (count > 1 && !taper && Math.abs(divider) < 0.35)
    )
      issue = "stripe";
    else if (pos.right > half - driver.width / 2) issue = "edge";
    if (!issue) run = undefined;
    else if (
      run?.issue !== issue ||
      // A gentle lane change can spend an entire car length over dashes.
      (issue === "stripe" &&
        !run.reported &&
        Math.abs(run.offset - pos.right) >= 0.2)
    )
      run = { issue, start: p, offset: pos.right, reported: false };
    if (crossedMedian || crossedDivider) {
      if (run) run.reported = true;
      if (crossedDivider) return "越过同向车道实线";
      if (issue === "merge")
        return "左车道结束后未合流，越过双实线驶入对向车道";
      return "越过道路中央双实线";
    }
    if (!run || run.reported || distance(p, run.start) < CAR_LENGTH) return;
    run.reported = true;
    if (issue === "merge") return "左车道结束后未合流，驶入对向车道";
    if (issue === "opposing") return "持续在对向车道行驶";
    if (issue === "edge") return "持续压道路边线行驶";
    return "持续压车道分隔线行驶";
  };
}
