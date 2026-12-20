import { laneArrows, zebraOffsets } from "../algorithms/roads/roadPaint.ts";
import { laneWidth } from "../algorithms/roads/lanes.ts";
import { move } from "../algorithms/roads/geometry.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Point } from "../data/roads.ts";
import type { Traffic } from "../data/traffic.ts";

// Build the same paint for the top-down street plan and the 3D surface.
// Heights here are offsets relative to the asphalt.
export function practiceMarkings(net: Network, traffic: Traffic) {
  const lines: number[] = [];
  function quad(
    out: number[],
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    dy: number,
  ) {
    for (const p of [a, b, c, c, d, a]) out.push(p[0], dy, p[1]);
  }
  function strip(
    out: number[],
    p: Point,
    yaw: number,
    from: number,
    to: number,
    offset: number,
    w: number,
  ) {
    const l = offset - w / 2,
      r = offset + w / 2;
    quad(
      out,
      move(p, yaw, from, l),
      move(p, yaw, from, r),
      move(p, yaw, to, r),
      move(p, yaw, to, l),
      0.045,
    );
  }

  // Paint only actual lane movements. A right branch meets the straight shaft.
  for (const road of net.roads) {
    const arrows = laneArrows(road);
    // Repeat the one-way direction after each bend.
    if (!road.roundabout && road.lanes === 1 && road.forward === 1) {
      for (const s of net.segments) {
        if (s.road !== road || s.length < 45) continue;
        arrows.push({
          point: move(s.a, s.yaw, s.length * 0.42),
          yaw: s.yaw,
          paths: [0],
          scale: 1,
        });
      }
    }
    for (const c of net.controls) {
      if (c.road !== road || c.stop || c.giveWay || c.turn?.length) continue;
      arrows.push({
        point: move(c.point, c.yaw, -12, c.edge - laneWidth(road) / 2),
        yaw: c.yaw,
        paths: [-Math.PI / 2, 0, Math.PI / 2],
        scale: 0.9,
      });
    }
    for (const { point: base, yaw, paths, scale } of arrows) {
      strip(lines, base, yaw, -2.3, 0.14, 0, 0.2);
      for (const turn of paths) {
        const angle = yaw + turn;
        const len = turn === 0 ? 2.45 : 1.26 * scale;
        const origin = turn === 0 ? base : move(base, yaw, 0.12);
        strip(lines, origin, angle, -0.08, len - 0.57 * scale, 0, 0.2);
        const tip = move(origin, angle, len);
        const tail = move(tip, angle, -0.71 * scale);
        quad(
          lines,
          tip,
          tip,
          move(tail, angle, 0, 0.39 * scale),
          move(tail, angle, 0, -0.39 * scale),
          0.045,
        );
      }
    }
  }
  for (const marker of traffic.signs.filter((s) => s.code === "merge-right")) {
    const road = net.roads.find((r) => r.id === marker.candidateWay)!;
    const yaw = ((marker.heading ?? 0) * Math.PI) / 180;
    const end = road.points.at(-2)!;
    for (const d of [22, 8]) {
      const base = move(end, yaw, -d);
      strip(lines, base, yaw, -2.4, -0.14, 0, 0.2);
      const angle = yaw + 0.51;
      strip(lines, base, angle, -0.23, 1.62, 0, 0.2);
      const tip = move(base, angle, 2.38);
      quad(
        lines,
        tip,
        tip,
        move(tip, angle, -0.98, 0.44),
        move(tip, angle, -0.98, -0.44),
        0.045,
      );
    }
  }
  for (const { point, yaw, zebra, road } of net.crossings) {
    if (!zebra) continue;
    for (const offset of zebraOffsets(road))
      strip(lines, point, yaw, -1.5, 1.5, offset, 0.5);
  }

  for (const { point: p, yaw, edge, lanes, road, giveWay } of net.controls) {
    const width = laneWidth(road);
    if (giveWay) {
      for (let d = 0.5; d < lanes * width; d += 0.68)
        strip(lines, p, yaw, -0.32, 0, edge - d, 0.39);
      continue;
    }
    strip(
      lines,
      p,
      yaw,
      -0.37,
      0,
      edge - (lanes * width) / 2,
      lanes * width - 0.58,
    );
  }
  return lines;
}
