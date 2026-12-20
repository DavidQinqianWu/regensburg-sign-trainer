import assert from "node:assert/strict";
import test from "node:test";
import { laneWidth } from "#core/algorithms/roads/lanes.ts";
import { local, move } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";
import { practiceSurface } from "#core/practice/practiceSurface.ts";

const net = roadNetwork(practiceMap().city);
const surface = practiceSurface(net);

test("asphalt has no seams, including the mouths of the roundabout and all curb returns", () => {
  // At road level every triangle edge must meet either another road
  // triangle or the foot of the curb. Compare to a tenth of a millimetre.
  const edges = new Map<string, number>();
  for (const mesh of [surface.asphalt, surface.curbs]) {
    const key = (i: number) =>
      [mesh[i]!, mesh[i + 2]!].map((x) => Math.round(x * 10000)).join(",");
    for (let i = 0; i < mesh.length; i += 9) {
      for (const offset of [0, 3, 6]) {
        const a = i + offset,
          b = i + ((offset + 3) % 9);
        if (mesh[a + 1] !== 0 || mesh[b + 1] !== 0) continue;
        const edge = [key(a), key(b)].sort().join("/");
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
  }
  assert.ok(edges.size > 0);
  for (const [edge, count] of edges) assert.equal(count, 2, edge);
});

test("road paint leaves every stop bar, yield bar and zebra crossing clear", () => {
  const { lines } = surface;
  assert.ok(lines.length > 0);
  function clear(
    origin: Point,
    yaw: number,
    start: number,
    end: number,
    left: number,
    right: number,
  ) {
    for (let i = 0; i < lines.length; i += 9) {
      const corners = [0, 3, 6].map((k) =>
        local([lines[i + k]!, lines[i + k + 2]!], origin, yaw),
      );
      assert.ok(
        corners.every((p) => p.ahead < start) ||
          corners.every((p) => p.ahead > end) ||
          corners.every((p) => p.right < left) ||
          corners.every((p) => p.right > right),
        "paint crosses a marking at " + origin,
      );
    }
  }
  for (const c of net.controls)
    clear(
      c.point,
      c.yaw,
      -0.4,
      0,
      c.edge - c.lanes * laneWidth(c.road) + 0.2,
      c.edge - 0.2,
    );
  for (const c of net.crossings)
    if (c.zebra) clear(c.point, c.yaw, -1.5, 1.5, -3.25, 3.25);
});

// Probe the triangles as drawn. A point inside a triangle lies on the
// same side of all three directed edges, irrespective of winding.
function covers(mesh: number[], [x, z]: Point) {
  for (let i = 0; i < mesh.length; i += 9) {
    let positive = false,
      negative = false;
    for (let k = 0; k < 9; k += 3) {
      const a = i + k,
        b = i + ((k + 3) % 9);
      const side =
        (mesh[b]! - mesh[a]!) * (z - mesh[a + 2]!) -
        (mesh[b + 2]! - mesh[a + 2]!) * (x - mesh[a]!);
      if (side > 1e-8) positive = true;
      if (side < -1e-8) negative = true;
    }
    if (positive !== negative) return true;
  }
  return false;
}

test("the raised island meets the kerb without covering any of the circulating lane", () => {
  const center: Point = [116, 0];
  for (let deg = 0; deg < 360; deg += 5) {
    const at = (d: number) => move(center, (deg * Math.PI) / 180, d);
    for (const d of [0, 5, 9.8]) {
      assert.ok(covers(surface.island, at(d)));
      assert.ok(!covers(surface.asphalt, at(d)));
    }
    for (const d of [10.55, 13, 15.4]) {
      assert.ok(!covers(surface.island, at(d)));
      assert.ok(covers(surface.asphalt, at(d)));
    }
  }
});

test("the south approach has a double centre line and a solid lane divider for the final 13 m", () => {
  const bar = net.controls.find((c) => c.lanes === 2)!;
  const paint = (metres: number, x: number) =>
    covers(surface.lines, move(bar.point, bar.yaw, -metres, x));
  for (const d of [1, 6, 12.95, 13.05, 17, 28, 40]) {
    assert.ok(paint(d, -1.77) && paint(d, -1.53));
    assert.ok(!paint(d, -1.65) && !paint(d, 0));
  }
  for (const d of [1, 4, 8, 12.95, 17, 23]) assert.ok(paint(d, 1.65));
  for (const d of [0.35, 13.05, 15, 20]) assert.ok(!paint(d, 1.65));
});

test("the northern taper drops one lane over 20 m and keeps the oncoming lane 3.3 m wide", () => {
  const seam = net.roads[1]!.points.at(-1)!;
  for (const d of [1, 5, 10, 15, 19.95]) {
    const half = 3.3 + (1.65 * d) / 20;
    const at = (x: number) => move(seam, 0, -d, x - (1.65 * d) / 20);
    assert.ok(Math.abs(at(half)[0] - 4.95) < 1e-6);
    // The matcher projects onto the sloped road centre, within 5 cm of the
    // mesh's parallel cross sections over this 20 m lane drop.
    assert.ok(Math.abs(net.nearest(at(half)).gap) < 0.05);
    assert.ok(Math.abs(net.nearest(at(-half)).gap) < 0.05);
    for (const side of [-1, 1]) {
      assert.ok(covers(surface.asphalt, at(side * (half - 0.01))));
      assert.ok(!covers(surface.asphalt, at(side * (half + 0.01))));
      assert.ok(covers(surface.lines, at(3.3 - half + side * 0.12)));
    }
    assert.ok(!covers(surface.lines, at(1.65)));
  }
});
