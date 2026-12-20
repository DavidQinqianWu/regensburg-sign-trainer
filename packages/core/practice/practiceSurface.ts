import {
  laneWidth,
  roadWidth,
  segmentWidth,
} from "../algorithms/roads/lanes.ts";
import { bearing, delta, distance, move } from "../algorithms/roads/geometry.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Point } from "../data/roads.ts";

const pi = Math.PI;
const corner = 3.7;
// Longitudinal paint ends short of each control bar. The examiner uses
// these same distances to distinguish a solid separator from a dashed one.
export const solidLength = 13;
export const barClearance = 0.55;
const islandRim = 0.65;
// Each cross section measures positive offsets towards the pavement.
type Section = (offset: number) => Point;
const section =
  (p: Point, yaw: number): Section =>
  (d) =>
    move(p, yaw, d);

function arc(center: Point, r: number, start: number, end: number) {
  const count = Math.ceil(Math.abs(end - start) / (pi / 72));
  return Array.from(
    { length: count + 1 },
    (_, i): Section =>
      (d) =>
        move(center, start + ((end - start) * i) / count, r + d),
  );
}

// Keep straight control nodes fixed. Round the short chords on the course's
// outer bends with tangent quadratic segments meeting halfway along each chord.
function smooth(points: Point[]) {
  return points
    .flatMap((p, i): Point[] => {
      const a = points[i - 1],
        b = points[i + 1];
      if (!a || !b) return [p];
      const from = bearing(p, a),
        to = bearing(p, b);
      if (Math.abs(delta(from + pi, to)) < 1e-6) return [p];
      const half = Math.min(distance(p, a), distance(p, b)) / 2;
      return [0, 0.25, 0.5, 0.75, 1].map((t) =>
        move(move(p, from, half * (1 - t) ** 2), to, half * t ** 2),
      );
    })
    .filter((p, i, list) => !i || distance(p, list[i - 1]!) > 0.001);
}

export function practiceSurface(net: Network) {
  const asphalt: number[] = [],
    island: number[] = [],
    shared: number[] = [],
    pavements: number[] = [],
    lines: number[] = [],
    curbs: number[] = [];
  function triangle(a: Point, b: Point, c: Point) {
    for (const [x, z] of [a, b, c]) asphalt.push(x, 0, z);
  }
  function quad(
    out: number[],
    p: Point,
    q: Point,
    s: Point,
    t: Point,
    y = 0,
    top = y,
  ) {
    const vertex = ([x, z]: Point, height: number) => out.push(x, height, z);
    vertex(p, y);
    vertex(q, top);
    vertex(s, top);
    vertex(s, top);
    vertex(t, y);
    vertex(p, y);
  }
  function band(
    out: number[],
    a: Section,
    b: Section,
    l: number,
    r: number,
    y: number,
    top = y,
  ) {
    quad(out, a(l), a(r), b(r), b(l), y, top);
  }
  function border(a: Section, b: Section, island = false, marked = true) {
    if (marked) band(lines, a, b, -0.19, -0.08, 0.02);
    band(curbs, a, b, 0, 0.025, 0, 0.12);
    band(curbs, a, b, 0.025, 0.19, 0.12);
    const width = island ? islandRim : 2;
    band(pavements, a, b, 0.19, width, 0.12);
    band(curbs, a, b, width, width, -0.16, 0.12);
  }

  const roads = net.roads.filter((r) => !r.roundabout);
  const trim = new Map<string, number>();
  const entries: { point: Point; half: number }[] = [];
  for (const p of net.junctions) {
    const rays: { yaw: number; half: number }[] = [];
    for (const { road, a, b } of net.segments) {
      if (road.roundabout) continue;
      const half = roadWidth(road) / 2;
      if (distance(p, a) < 1e-5) rays.push({ yaw: bearing(p, b), half });
      if (distance(p, b) < 1e-5) rays.push({ yaw: bearing(p, a), half });
    }
    if (rays.length === 1) {
      entries.push({ point: p, half: rays[0]!.half });
      continue;
    }
    // A perpendicular junction is a fan bounded by the cut ends of
    // the streets and tangent quarter circles between neighbouring arms.
    const cut = Math.max(...rays.map((r) => r.half)) + corner;
    trim.set(String(p), cut);
    rays.sort((a, b) => a.yaw - b.yaw);
    for (const [i, { yaw, half }] of rays.entries()) {
      const adjacent = rays[(i + 1) % rays.length]!;
      const next = adjacent.yaw + (i === rays.length - 1 ? 2 * pi : 0);
      const left = move(p, yaw, cut, -half),
        right = move(p, yaw, cut, half);
      triangle(p, left, right);
      // The tangent on each arm starts one radius beyond the opposite
      // curb. Short straight returns connect narrower arms to the common cut.
      const edge = [section(right, yaw + pi / 2)];
      if (next - yaw < 0.75 * pi) {
        const center = move(p, yaw, adjacent.half + corner, half + corner);
        edge.push(...arc(center, -corner, yaw + pi / 2, next - pi / 2));
      }
      edge.push(section(move(p, next, cut, -adjacent.half), next - pi / 2));
      for (let k = 1; k < edge.length; k++) {
        const a = edge[k - 1]!,
          b = edge[k]!;
        if (distance(a(0), b(0)) < 1e-5) continue;
        border(a, b);
        triangle(p, a(0), b(0));
      }
    }
  }

  // At each radial entry the fillet centre is exactly one corner radius
  // outside the circulating lane and one radius beyond the approach edge.
  const ring = net.roads.find((r) => r.roundabout);
  if (ring) {
    const points = ring.points.slice(0, -1);
    const center: Point = [0, 0];
    for (const [x, z] of points) {
      center[0] += x / points.length;
      center[1] += z / points.length;
    }
    const radius = distance(center, points[0]!);
    const outer = radius + roadWidth(ring) / 2,
      inner = radius - roadWidth(ring) / 2;
    const mouths = entries
      .map(({ point, half }) => {
        const angle = Math.asin((half + corner) / (outer + corner));
        const cut = (outer + corner) * Math.cos(angle);
        trim.set(String(point), cut - radius);
        return { yaw: bearing(center, point), angle, cut, half };
      })
      .sort((a, b) => a.yaw - b.yaw);
    function islandEdge(p: Point) {
      const yaw = bearing(center, p);
      return section(move(center, yaw, inner), yaw + pi);
    }
    function ringStrip(edge: Section[], opening = false) {
      for (let i = 1; i < edge.length; i++) {
        const a = edge[i - 1]!,
          b = edge[i]!;
        const c = islandEdge(a(0)),
          d = islandEdge(b(0));
        if (opening) {
          // Keep the entire mouth as one straight edge shared with the
          // adjacent road, while the island still follows its circle.
          const lip = edge[0]!(0);
          triangle(lip, c(0), d(0));
          if (i === edge.length - 1) triangle(lip, d(0), b(0));
        } else {
          quad(asphalt, a(0), b(0), d(0), c(0));
          border(a, b);
        }
        border(c, d, true);
        // Use the very same rim vertices to close the island. A low grassy
        // rise makes the edge visible from the driver's seat at all entries.
        const [x, z] = c(islandRim),
          [u, v] = d(islandRim);
        island.push(x, 0.12, z, u, 0.12, v, center[0], 0.85, center[1]);
      }
    }
    if (!mouths.length) ringStrip(arc(center, outer, 0, 2 * pi));
    for (const [i, { yaw, angle, cut, half }] of mouths.entries()) {
      const adjacent = mouths[(i + 1) % mouths.length]!;
      const next = adjacent.yaw + (i === mouths.length - 1 ? 2 * pi : 0);
      for (const side of [-1, 1]) {
        const end = yaw + side * angle;
        ringStrip(
          arc(
            move(center, end, outer + corner),
            -corner,
            end,
            yaw + (side * pi) / 2,
          ),
        );
      }
      ringStrip(
        Array.from({ length: 13 }, (_, k) =>
          section(move(center, yaw, cut, half * (k / 6 - 1)), yaw),
        ),
        true,
      );
      ringStrip(arc(center, outer, yaw + angle, next - adjacent.angle));
    }
  }

  for (const road of roads) {
    const half = roadWidth(road) / 2,
      width = laneWidth(road);
    const narrows = !!road.profile?.endWidth;
    const points = narrows ? road.points : smooth(road.points);
    const stations: number[] = [0];
    for (let i = 1; i < points.length; i++)
      stations.push(stations[i - 1]! + distance(points[i - 1]!, points[i]!));
    const total = stations.at(-1)!;
    const taper = narrows ? stations.at(-2)! : total;
    const backward = road.lanes - road.forward;
    const controls = (road.controls ?? []).map((c) => ({
      at: stations[points.indexOf(road.points[c.index]!)]!,
      sign: c.reverse ? -1 : 1,
      lanes: c.reverse ? backward : road.forward,
    }));
    const approach = controls.find((c) => c.lanes > 1);
    const solid = approach ? approach.at - solidLength * approach.sign : 0;
    const gaps: { at: number; cut: number; blank: number }[] = [];
    // Leave a space between the taper's double line and the first dash.
    if (
      !trim.has(String(points[0])) &&
      roads.some(
        (prev) =>
          roadWidth(prev) > 2 * half &&
          distance(prev.points.at(-1)!, points[0]!) < 1e-5,
      )
    )
      gaps.push({ at: 0, cut: 0, blank: 0.5 });
    for (const [i, p] of points.entries()) {
      const cut = trim.get(String(p)) ?? 0;
      const zebra = net.crossings.some((c) => c.zebra && c.point === p);
      const stop = net.controls.some((c) => c.point === p);
      if (cut || zebra || stop)
        gaps.push({
          at: stations[i]!,
          cut,
          blank: zebra ? 1.8 : stop ? 0.75 : cut + 0.5,
        });
    }
    // Keep an uninterrupted edge and an even dash phase through bends.
    // Omit an entire dash if any of it touches a stop line or crossing.
    const ends = gaps
      .filter((g) => g.cut)
      .flatMap(({ at, cut }) => [at - cut, at + cut]);
    const breaks = [...ends, taper];
    const living = road.kind === "living_street";
    const gate = 14;
    if (living) breaks.push(gate, total - gate);
    for (const { at, sign } of controls) breaks.push(at - sign * barClearance);
    // Align dash phase so a gap always precedes the final solid line.
    for (let d = solid % 3; d < total; d += 3) breaks.push(d);
    breaks.sort((a, b) => a - b);
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1]!,
        q = points[i]!,
        yaw = bearing(p, q);
      const start = stations[i - 1]!,
        end = stations[i]!;
      const edgeAt = (d: number) =>
        segmentWidth(road, i - 1, (d - start) / (end - start)) / 2;
      const prev = points[i - 2],
        next = points[i + 1];
      const first = prev ? delta(bearing(prev, p), yaw) / 2 : 0;
      const last = next ? delta(bearing(q, next), yaw) / 2 : 0;
      function at(d: number): Section {
        // Keep sections parallel at both ends of a taper. This holds the
        // through lane straight as the road centre shifts under it.
        if (narrows)
          return section(
            move(p, yaw, d - start),
            bearing(points[0]!, points[1]!) + pi / 2,
          );
        // Meet the tangent of an intersection squarely, even if the
        // next vertex on a long straight is already part of a bend.
        const slope = ends.includes(d)
          ? 0
          : first + ((last - first) * (d - start)) / (end - start);
        return (offset) =>
          move(
            move(p, yaw, d - start),
            yaw + slope + pi / 2,
            offset / Math.cos(slope),
          );
      }
      let from = start;
      for (const to of [...breaks.filter((d) => d > start && d < end), end]) {
        const middle = (from + to) / 2;
        const a = at(from),
          b = at(to);
        const ha = edgeAt(from),
          hb = edgeAt(to);
        const length = to - from;
        from = to;
        if (length < 1e-6 || gaps.some((g) => Math.abs(middle - g.at) < g.cut))
          continue;
        quad(asphalt, a(-ha), a(ha), b(hb), b(-hb));
        if (living && middle >= gate && middle <= total - gate) {
          // A single, unstriped surface up to the edge of the footway.
          // No raised kerb separating pedestrians from vehicle traffic.
          band(shared, a, b, -ha - 2, ha + 2, 0.008);
          for (const side of [-1, 1]) {
            const edge = side * ha;
            band(curbs, a, b, edge, edge, -0.16, 0);
            band(curbs, a, b, edge + side * 2, edge + side * 2, -0.16, 0.008);
          }
          continue;
        }
        for (const side of [-1, 1])
          border(
            (d) => a(side * (ha + d)),
            (d) => b(side * (hb + d)),
            false,
            road.marked,
          );
        if (!road.marked) continue;
        const sign = approach?.sign ?? 1;
        const phase = (((sign * (middle - solid)) % 6) + 6) % 6;
        const dash = middle + sign * (1.5 - phase);
        const dashed =
          phase < 3 && !gaps.some((g) => Math.abs(dash - g.at) < g.blank + 1.5);
        if (road.lanes < 3) {
          if (dashed && road.lanes === 2)
            band(lines, a, b, -0.075, 0.075, 0.02);
          continue;
        }
        // The three-lane arms are bounded by a control or an open seam.
        // Keep paint out of the junction beyond each stop or yield bar.
        if (controls.some((c) => (c.at - middle) * c.sign < barClearance))
          continue;
        const medianA: Section = (d) => a(backward * width - ha + d);
        const medianB: Section = (d) => b(backward * width - hb + d);
        for (const offset of [-0.12, 0.12])
          band(lines, medianA, medianB, offset - 0.055, offset + 0.055, 0.02);
        if (middle >= taper) continue;
        for (let lane = 1; lane < road.lanes; lane++) {
          if (lane === backward) continue;
          const continuous =
            approach &&
            Math.sign(lane - backward) === sign &&
            (middle - solid) * sign >= 0;
          const offset = lane * width - half;
          if (continuous || dashed)
            band(lines, a, b, offset - 0.075, offset + 0.075, 0.02);
        }
      }
    }
  }
  return { asphalt, pavements, lines, curbs, island, shared };
}
