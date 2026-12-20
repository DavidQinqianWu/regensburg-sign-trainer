import { roadWidth } from "../algorithms/roads/lanes.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Point, Road } from "../data/roads.ts";

// The two-way track runs east of the western section of the orbital road.
// The lane centres, crossings and kerb ramps are also used by moving riders.
export function cityCycleTrack(roads: readonly Road[]) {
  const outer = roads.find((r) => r.id === 4 && r.name === "环城路");
  if (!outer) return;
  const west = Math.min(...outer.points.map((p) => p[0]));
  const halfWidth = 1,
    laneOffset = 0.46;
  const x = west + roadWidth(outer) / 2 + 2 + halfWidth;
  const end = 78,
    high = 0.132,
    low = 0.027;
  const crossings = roads
    .filter((r) => r !== outer)
    .flatMap((road) =>
      road.points.slice(1).flatMap((b, i) => {
        const a = road.points[i]!;
        if (
          Math.abs(a[1]) >= end ||
          a[1] !== b[1] ||
          Math.min(a[0], b[0]) !== west
        )
          return [];
        return [{ road, z: a[1], half: roadWidth(road) / 2 }];
      }),
    )
    .sort((a, b) => a.z - b.z);
  const height = (z: number) => {
    for (const c of crossings) {
      const inset = c.half - Math.abs(z - c.z);
      if (inset > 0) return high - (high - low) * Math.min(1, inset / 1.5);
    }
    return high;
  };
  return { outer, x, end, halfWidth, laneOffset, high, low, crossings, height };
}

// Shared by the street plan and the inclined 3D scene. Heights are offsets
// above the local ground plane, before scene.ts applies the course grade.
export function cityPaths(net: Network) {
  const cycle: number[] = [],
    dashes: number[] = [],
    walkway: number[] = [];
  function quad(
    out: number[],
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    y: number,
    other = y,
  ) {
    for (const p of [a, b, c, c, d, a])
      out.push(p[0], p === a || p === b ? y : other, p[1]);
  }
  function wall([x, z]: Point, [u, v]: Point, h: number, k: number) {
    const a = [x, h, z],
      b = [x, -0.16, z],
      c = [u, -0.16, v],
      d = [u, k, v];
    walkway.push(...a, ...b, ...c, ...c, ...d, ...a);
  }

  // The crossing symbol is viewed from the approaching side street.
  function bicycle(x: number, z: number, y: number) {
    const point = (u: number, v: number): Point => [x - v, z + u];
    for (const wheel of [-0.57, 0.57]) {
      const rim = (i: number, r: number) =>
        point(
          wheel + Math.cos((i * Math.PI) / 7) * r,
          -0.17 + Math.sin((i * Math.PI) / 7) * r,
        );
      for (let i = 0; i < 14; i++)
        quad(
          dashes,
          rim(i, 0.255),
          rim(i, 0.32),
          rim(i + 1, 0.32),
          rim(i + 1, 0.255),
          y,
        );
    }
    function stroke(u: number, v: number, du: number, dv: number) {
      const scale = 0.034 / Math.hypot(du, dv);
      const a = dv * scale,
        b = -du * scale;
      quad(
        dashes,
        point(u + a, v + b),
        point(u - a, v - b),
        point(u + du - a, v + dv - b),
        point(u + du + a, v + dv + b),
        y,
      );
    }
    stroke(-0.57, -0.17, 0.5, 0);
    stroke(-0.57, -0.17, 0.3, 0.4);
    stroke(-0.07, -0.17, -0.26, 0.54);
    stroke(-0.46, 0.37, 0.27, 0);
    stroke(-0.27, 0.23, 0.7, 0);
    stroke(-0.07, -0.17, 0.5, 0.4);
    stroke(0.57, -0.17, -0.23, 0.67);
    stroke(0.34, 0.5, 0.21, 0);
  }

  const track = cityCycleTrack(net.roads);
  if (track) {
    const { x, end, high, low, halfWidth, laneOffset, crossings, height } =
      track;
    // Finish each 1.5 m ramp before the kerb. Split painted dashes at
    // the same stations so they follow the surface through the change of grade.
    const cuts = [
      -end,
      ...crossings.flatMap(({ z, half }) => [
        z - half,
        z - half + 1.5,
        z + half - 1.5,
        z + half,
      ]),
      end,
    ];
    function strip(
      out: number[],
      left: number,
      right: number,
      from: number,
      to: number,
      raise: number,
    ) {
      let start = from;
      for (const z of [...cuts.filter((c) => c > from && c < to), to]) {
        const a: Point = [left, start],
          b: Point = [right, start],
          c: Point = [right, z],
          d: Point = [left, z];
        const h = height(start) + raise,
          k = height(z) + raise;
        quad(out, a, b, c, d, h, k);
        if (out === cycle) {
          // The western edge touches the existing pavement. Close both
          // flanks to ground so the raised path is solid from low views.
          wall(a, d, h, k);
          wall(b, c, h, k);
        }
        start = z;
      }
    }
    strip(cycle, x - halfWidth, x + halfWidth, -end, end, 0);
    for (const { z, half } of crossings) {
      for (const side of [-1, 1]) {
        const edge = x + side * 0.9;
        for (let i = 0; i < Math.floor(half * 2); i++)
          strip(
            dashes,
            edge - 0.08,
            edge + 0.08,
            z - half + i + 0.23,
            z - half + i + 0.77,
            0.012,
          );
        // A small arrow in the right half of each approach makes both
        // directions legible without adding a centre line to the crossing.
        const lane = x + side * laneOffset;
        const base = z + side * (half + 4);
        const head = base - side * 0.45;
        const y = high + 0.012;
        strip(
          dashes,
          lane - 0.05,
          lane + 0.05,
          base - 0.45,
          base + 0.45,
          0.012,
        );
        dashes.push(
          lane - 0.2,
          y,
          head,
          lane + 0.2,
          y,
          head,
          lane,
          y,
          head - side * 0.42,
        );
      }
      bicycle(x, z, low + 0.012);
    }
    // Both ends blend into the existing footway. The outside edge follows
    // a smooth S curve while the inside edge remains flush with the path.
    for (const side of [-1, 1]) {
      const outside = (t: number): Point => [
        x + 1 - 2 * t * t * (3 - 2 * t),
        side * (end + 10 * t),
      ];
      for (let i = 0; i < 10; i++) {
        const a = outside(i / 10),
          b = outside((i + 1) / 10);
        const h = high - (0.012 * i) / 10,
          k = high - (0.012 * (i + 1)) / 10;
        if (i === 9) walkway.push(x - 1, h, a[1], a[0], h, a[1], b[0], k, b[1]);
        else quad(walkway, [x - 1, a[1]], a, b, [x - 1, b[1]], h, k);
        wall(a, b, h, k);
        wall([x - 1, a[1]], [x - 1, b[1]], h, k);
      }
    }
  }

  return { cycle, dashes, walkway };
}
