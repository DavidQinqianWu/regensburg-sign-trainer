import { distance } from "../algorithms/roads/geometry.ts";
import { roadLayer } from "../algorithms/roads/roadVisibility.ts";
import type { Point, Road } from "../data/roads.ts";

// Distance between height samples along a road, in metres.
export const sampleSpacing = 10;
export const clearance = 5.4;
export const samplesIn = (length: number) =>
  Math.max(1, Math.round(length / sampleSpacing));

type Bend = { a: number; v: number; b: number; la: number; lb: number };

// Give every road a longitudinal profile. Ground roads follow their measured
// heights, bridges and tunnels span between their ends, and wherever two
// roads cross on different levels the upper one keeps its headroom. The
// deck heights are estimates: neither OSM nor the survey contains them.
export function solveElevation(
  roads: Road[],
  ground: (p: Point) => number,
  water: (p: Point) => number | undefined,
  // Measured on the carriageway, at a distance from the start of the way.
  surveyed: (road: Road, at: number) => number | undefined,
) {
  const target: number[] = [],
    weight: number[] = [],
    points: Point[] = [];
  const nodes = new Map<number, number>();
  // Where a structure meets an ordinary road, the ground still counts.
  const abutments = new Set(
    roads.flatMap((r) => (r.bridge || r.tunnel ? [] : r.nodeIds!)),
  );
  const vertex = (p: Point, y: number | undefined) => {
    target.push(y ?? ground(p));
    return points.push(p) - 1;
  };
  const lines = roads.map((road) => {
    const free = road.bridge || road.tunnel;
    const line: { v: number; at: number }[] = [];
    let at = 0;
    road.points.forEach((p, i) => {
      if (i) {
        const a = road.points[i - 1]!;
        const length = distance(a, p);
        const n = samplesIn(length);
        for (let k = 1; k < n; k++) {
          const q: Point = [a[0] + ((p[0] - a[0]) * k) / n, a[1] + ((p[1] - a[1]) * k) / n];
          const v = vertex(q, surveyed(road, at + (length * k) / n));
          weight[v] = free ? 0 : 1;
          line.push({ v, at: at + (length * k) / n });
        }
        at += length;
      }
      const id = road.nodeIds![i]!;
      const measured = surveyed(road, at);
      if (!nodes.has(id)) {
        nodes.set(id, vertex(p, measured));
        weight[nodes.get(id)!] = 1;
      }
      const v = nodes.get(id)!;
      // A way over a bridge has none, but the street it starts from does.
      if (measured !== undefined) target[v] = measured;
      if (free) {
        weight[v] = Math.min(weight[v]!, abutments.has(id) ? 0.12 : 0);
      }
      line.push({ v, at });
    });
    return line;
  });

  // A deck rarely begins exactly where the map says, and the ground beside
  // it falls away. Trust the survey less in the last metres.
  roads.forEach((road, r) => {
    if (road.bridge || road.tunnel) return;
    const line = lines[r]!;
    for (const end of [line[0]!, line.at(-1)!]) {
      if (weight[end.v]! > 0.5) continue;
      for (const s of line)
        weight[s.v] = Math.min(weight[s.v]!, 0.12 + Math.abs(s.at - end.at) / 18);
    }
  });
  // No street is as steep as an abutment. Where the ground drops off before
  // a deck, or rises over a portal, the structure begins there already. A
  // short gap with steep sides is a deck that the map does not mention.
  const cliff = (a: { v: number; at: number }, b: { v: number; at: number }) => {
    const [rise, run] = [target[b.v]! - target[a.v]!, Math.abs(b.at - a.at)];
    return Math.abs(rise) > 0.2 + 0.2 * run ? Math.sign(rise) : 0;
  };
  roads.forEach((road, r) => {
    if (road.bridge || road.tunnel) return;
    const line = lines[r]!;
    for (const way of [line, [...line].reverse()]) {
      const end = way.at(-1)!;
      if (weight[end.v]! > 0.5) continue;
      const near = way.filter((s) => Math.abs(s.at - end.at) < 60);
      const edge = near.findIndex((s, i) => i && cliff(near[i - 1]!, s));
      if (edge > 0) for (const s of near.slice(edge)) weight[s.v] = 0;
    }
    for (let i = 1; i < line.length; i++) {
      if (cliff(line[i - 1]!, line[i]!) >= 0) continue;
      for (let j = i + 1; j < line.length && line[j]!.at - line[i]!.at < 60; j++) {
        if (cliff(line[j - 1]!, line[j]!) <= 0) continue;
        for (let k = i; k < j; k++) weight[line[k]!.v] = 0;
        i = j;
        break;
      }
    }
  });

  const bends: Bend[] = [];
  const ends = new Map<number, { v: number; other: number; length: number; angle: number }[]>();
  for (const line of lines) {
    for (let i = 1; i < line.length - 1; i++) {
      const [a, v, b] = [line[i - 1]!, line[i]!, line[i + 1]!];
      bends.push({ a: a.v, v: v.v, b: b.v, la: v.at - a.at, lb: b.at - v.at });
    }
    if (line.length < 2) continue;
    for (const [e, n] of [
      [line[0]!, line[1]!],
      [line.at(-1)!, line.at(-2)!],
    ] as const) {
      const p = points[e.v]!,
        q = points[n.v]!;
      const list = ends.get(e.v) ?? [];
      list.push({
        v: e.v,
        other: n.v,
        length: Math.abs(e.at - n.at),
        angle: Math.atan2(q[0] - p[0], p[1] - q[1]),
      });
      ends.set(e.v, list);
    }
  }
  // Continue the profile smoothly from one way into the next.
  for (const list of ends.values())
    for (const [i, a] of list.entries())
      for (const b of list.slice(i + 1))
        if (Math.cos(a.angle - b.angle) < -0.8)
          bends.push({ a: a.other, v: a.v, b: b.other, la: a.length, lb: b.length });

  const y = Float64Array.from(target);
  const crossings = findCrossings(roads, lines, points);
  // Collect the energy of all terms as one sparse row per vertex.
  const stiffness = 1.5;
  const rows = points.map(() => new Map<number, number>());
  const couple = (i: number, j: number, k: number) =>
    rows[i]!.set(j, (rows[i]!.get(j) ?? 0) + k);
  for (const { a, v, b, la, lb } of bends) {
    const p = sampleSpacing / Math.max(la, 2),
      q = sampleSpacing / Math.max(lb, 2);
    const terms = [[a, p], [v, -p - q], [b, q]] as const;
    for (const [i, c] of terms) for (const [j, d] of terms) couple(i, j, stiffness * c * d);
  }
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1]!,
        b = line[i]!;
      const k = 0.02 * Math.min(1, sampleSpacing / Math.max(1, b.at - a.at));
      for (const [u, v] of [[a.v, b.v], [b.v, a.v]] as const) {
        couple(u, u, k);
        couple(u, v, -k);
      }
    }
  const first = new Int32Array(points.length + 1);
  rows.forEach((row, v) => (first[v + 1] = first[v]! + row.size - Number(row.has(v))));
  const column = new Int32Array(first.at(-1)!),
    value = new Float64Array(first.at(-1)!),
    diagonal = new Float64Array(points.length),
    right = new Float64Array(points.length);
  rows.forEach((row, v) => {
    const w = weight[v]! + 1e-4;
    diagonal[v] = w + (row.get(v) ?? 0);
    right[v] = w * target[v]!;
    let at = first[v]!;
    for (const [j, k] of row)
      if (j !== v) {
        column[at] = j;
        value[at++] = k;
      }
  });
  // Start every deck as a straight line between its abutments. The terrain
  // below a bridge is the river bed and far from the final shape.
  const free: number[] = [];
  weight.forEach((w, v) => w || free.push(v));
  const floors = free.flatMap((v) => {
    const level = water(points[v]!);
    return level === undefined ? [] : [{ v, least: level + clearance + 1 }];
  });
  const beside: number[][] = points.map(() => []);
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      beside[line[i - 1]!.v]!.push(line[i]!.v);
      beside[line[i]!.v]!.push(line[i - 1]!.v);
    }
  for (let sweep = 0; sweep < 1500; sweep++)
    for (const v of free) {
      const mean = beside[v]!.reduce((n, o) => n + y[o]!, 0) / beside[v]!.length;
      y[v] = y[v]! + 1.85 * (mean - y[v]!);
    }
  // Over-relaxed Gauss-Seidel, projected onto the headroom constraints.
  for (let sweep = 0; sweep < 1300; sweep++) {
    const relax = sweep < 250 ? 1.6 : 1;
    for (let v = 0; v < y.length; v++) {
      let sum = right[v]!;
      for (let k = first[v]!; k < first[v + 1]!; k++) sum -= value[k]! * y[column[k]!]!;
      y[v] = y[v]! + relax * (sum / diagonal[v]! - y[v]!);
    }
    if (sweep >= 250) for (const c of crossings) {
      const gap = mix(y, c.upper) - mix(y, c.lower);
      if (gap >= clearance) continue;
      const push = clearance - gap;
      shift(y, c.upper, push * c.share);
      shift(y, c.lower, push * (c.share - 1));
    }
    if (sweep >= 250) for (const { v, least } of floors) y[v] = Math.max(y[v]!, least);
  }
  return {
    crossings: crossings.map((c) => ({
      point: c.point,
      upper: c.a,
      lower: c.b,
      gap: mix(y, c.upper) - mix(y, c.lower),
    })),
    profiles: roads.map((road, r) => {
      const line = lines[r]!;
      let next = 0;
      return road.points.slice(1).map((p, i) => {
        const n = samplesIn(distance(road.points[i]!, p));
        const heights = line.slice(next, next + n + 1).map((s) => y[s.v]!);
        next += n;
        return heights;
      });
    }),
  };
}

type Spot = { a: number; b: number; t: number };
const mix = (y: Float64Array, s: Spot) => y[s.a]! * (1 - s.t) + y[s.b]! * s.t;
function shift(y: Float64Array, s: Spot, by: number) {
  y[s.a]! += by;
  y[s.b]! += by;
}

function findCrossings(
  roads: Road[],
  lines: { v: number; at: number }[][],
  points: Point[],
) {
  type Piece = { road: Road; a: number; b: number };
  const cells = new Map<string, Piece[]>();
  const structures: Piece[] = [];
  roads.forEach((road, r) => {
    const line = lines[r]!;
    for (let i = 1; i < line.length; i++) {
      const piece = { road, a: line[i - 1]!.v, b: line[i]!.v };
      const [p, q] = [points[piece.a]!, points[piece.b]!];
      if (roadLayer(road)) structures.push(piece);
      for (let x = Math.floor(Math.min(p[0], q[0]) / 40); x <= Math.floor(Math.max(p[0], q[0]) / 40); x++)
        for (let z = Math.floor(Math.min(p[1], q[1]) / 40); z <= Math.floor(Math.max(p[1], q[1]) / 40); z++) {
          const key = x + ":" + z;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key)!.push(piece);
        }
    }
  });
  const seen = new Set<string>();
  const out: { a: Road; b: Road; upper: Spot; lower: Spot; share: number; point: Point }[] = [];
  for (const s of structures) {
    const [p, q] = [points[s.a]!, points[s.b]!];
    const keys = new Set([
      Math.floor(p[0] / 40) + ":" + Math.floor(p[1] / 40),
      Math.floor(q[0] / 40) + ":" + Math.floor(q[1] / 40),
    ]);
    for (const key of keys)
      for (const o of cells.get(key) ?? []) {
        if (roadLayer(o.road) === roadLayer(s.road)) continue;
        if (new Set([s.a, s.b, o.a, o.b]).size < 4) continue;
        const id = [Math.min(s.a, o.a), Math.max(s.a, o.a), Math.min(s.b, o.b)].join(":");
        if (seen.has(id)) continue;
        const [u, v] = [points[o.a]!, points[o.b]!];
        const dx = q[0] - p[0],
          dz = q[1] - p[1],
          ex = v[0] - u[0],
          ez = v[1] - u[1];
        const det = dx * ez - dz * ex;
        if (Math.abs(det) < 1e-6) continue;
        const t = ((u[0] - p[0]) * ez - (u[1] - p[1]) * ex) / det;
        const w = ((u[0] - p[0]) * dz - (u[1] - p[1]) * dx) / det;
        if (t < 0 || t > 1 || w < 0 || w > 1) continue;
        seen.add(id);
        const mine = { a: s.a, b: s.b, t },
          theirs = { a: o.a, b: o.b, t: w };
        const above = roadLayer(s.road) > roadLayer(o.road);
        const upper = above ? s.road : o.road,
          lower = above ? o.road : s.road;
        // The structure makes room, not the street at ground level.
        const share = roadLayer(lower) < 0 ? (roadLayer(upper) > 0 ? 0.5 : 0) : 1;
        out.push({
          a: upper,
          b: lower,
          upper: above ? mine : theirs,
          lower: above ? theirs : mine,
          share,
          point: [p[0] + dx * t, p[1] + dz * t],
        });
      }
  }
  return out;
}
