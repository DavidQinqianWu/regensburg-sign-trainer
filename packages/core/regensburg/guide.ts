import type { approachMap } from "../algorithms/roads/approaches.ts";
import { bearing, delta, distance, local } from "../algorithms/roads/geometry.ts";
import { laneWidth } from "../algorithms/roads/lanes.ts";
import type { Control, Network } from "../algorithms/roads/network.ts";
import type { DirectedEdge } from "../algorithms/roads/routing.ts";
import type { Point } from "../data/roads.ts";

const minor = new Set(["service", "living_street", "track", "motorway_link", "trunk_link"]);

// The way a driver goes who follows the road: the straightest legal
// continuation, and the opposite side of a roundabout.
export function roadGuide(model: ReturnType<typeof approachMap>) {
  const yawOf = (e: DirectedEdge) =>
    bearing(e.road.points[e.i + Number(e.reverse)]!, e.road.points[e.i + Number(!e.reverse)]!);
  let entry: number | undefined;

  return (p: Point, edge: DirectedEdge | undefined, reach: number) => {
    if (!edge) return { direction: "自由驾驶", path: [] as Point[] };
    if (!edge.road.roundabout) entry = yawOf(edge);
    let heading = entry ?? yawOf(edge);
    let direction = edge.road.name ? "沿 " + edge.road.name + " 行驶" : "沿路行驶";
    const path: Point[] = [p];
    let length = 0,
      told = edge.road.roundabout === true;
    if (told) direction = "环岛内，对面出口驶出";
    const seen = new Set<DirectedEdge>();
    for (let e: DirectedEdge | undefined = edge; e && length < reach && !seen.has(e); ) {
      seen.add(e);
      const end = e.road.points[e.i + Number(!e.reverse)]!;
      length += distance(path.at(-1)!, end);
      path.push(end);
      const here: DirectedEdge = e;
      if (!here.road.roundabout) heading = yawOf(here);
      const options = model.graph.successors(here);
      const cost = (n: DirectedEdge): number => {
        const turn = Math.abs(delta(heading, yawOf(n)));
        if (here.road.roundabout) return n.road.roundabout ? 0.85 : turn;
        return (
          turn +
          (n.road.id === here.road.id ? -0.35 : 0) +
          (n.road.name && n.road.name === here.road.name ? -0.25 : 0) +
          (minor.has(n.road.kind ?? "") && !minor.has(here.road.kind ?? "") ? 0.7 : 0)
        );
      };
      const next: DirectedEdge | undefined = options.sort((a, b) => cost(a) - cost(b))[0];
      if (!next && !told) {
        direction = "前方道路尽头";
        told = true;
      }
      if (next && !told) {
        const turn = delta(heading, yawOf(next));
        if (next.road.roundabout) direction = "前方环岛，对面出口驶出";
        else if (options.length > 1 && Math.abs(turn) > 0.7)
          direction = "建议" + (turn < 0 ? "左转" : "右转") + (next.road.name ? "进入 " + next.road.name : "");
        else if (next.road.name && next.road.name !== edge.road.name) direction = "前方进入 " + next.road.name;
        told = direction !== (edge.road.name ? "沿 " + edge.road.name + " 行驶" : "沿路行驶");
      }
      e = next;
    }
    return { direction, path };
  };
}

// The next line on this road that is marked by a sign or signal. Approaches
// that merely have to yield by rule have no line to announce.
export function nextControl(net: Network, p: Point, front: Point, yaw: number, edge?: DirectedEdge): Control | undefined {
  let best: Control | undefined,
    gap = 60;
  for (const c of net.controls) {
    if (c.implicit || Math.abs(c.point[0] - p[0]) > 65 || Math.abs(c.point[1] - p[1]) > 65) continue;
    if (Math.cos(yaw - c.yaw) < 0.9) continue;
    // A street is often mapped in several pieces around a junction.
    if (edge && c.road.id !== edge.road.id && (!c.road.name || c.road.name !== edge.road.name)) continue;
    const { ahead } = local(front, c.point, c.yaw);
    const { right, ahead: origin } = local(p, c.point, c.yaw);
    if (ahead > 0 || -ahead > gap || right < c.edge - c.lanes * laneWidth(c.road) || right > c.edge) continue;
    gap = -ahead;
    best = c;
  }
  return best;
}
