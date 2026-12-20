import assert from "node:assert/strict";
import test from "node:test";
import { cityPaths } from "#core/practice/cityPaths.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";
import { practiceMap } from "#core/practice/practiceMap.ts";

const { city, traffic } = practiceMap();
const net = roadNetwork(city);
const { cycle, dashes, walkway } = cityPaths(net);

// Interpolate a height directly on the rendered triangles. Vertical faces
// have zero area in plan view and cannot act as a riding surface.
function height(mesh: number[], [x, z]: Point) {
  for (let i = 0; i < mesh.length; i += 9) {
    const dx = x - mesh[i]!,
      dz = z - mesh[i + 2]!;
    const ux = mesh[i + 3]! - mesh[i]!,
      uz = mesh[i + 5]! - mesh[i + 2]!;
    const vx = mesh[i + 6]! - mesh[i]!,
      vz = mesh[i + 8]! - mesh[i + 2]!;
    const det = ux * vz - vx * uz;
    if (Math.abs(det) < 1e-10) continue;
    const u = (dx * vz - dz * vx) / det,
      v = (dz * ux - dx * uz) / det;
    if (u >= -1e-7 && v >= -1e-7 && u + v <= 1.0000001)
      return (1 - u - v) * mesh[i + 1]! + u * mesh[i + 4]! + v * mesh[i + 7]!;
  }
}

test("the 2 m track is continuous and both ends blend back into the pavement", () => {
  for (const x of [-110.48, -109.5, -108.52]) {
    let last = 0.132;
    for (let i = -780; i <= 780; i++) {
      const y = height(cycle, [x, i / 10]);
      assert.ok(y !== undefined && Math.abs(y - last) < 0.008);
      last = y;
    }
  }
  for (const side of [-1, 1]) {
    assert.equal(
      height(walkway, [-109.5, side * 78]),
      height(cycle, [-109.5, side * 78]),
    );
    assert.ok(Math.abs(height(walkway, [-110.5, side * 88])! - 0.12) < 1e-6);
  }
  for (const sign of traffic.signs.filter((s) => s.code === "237"))
    assert.equal(height(cycle, mapPoint(sign)), undefined);
});

test("both street crossings have white boundaries and a symbol entirely before the yield bars", () => {
  const bars = net.controls.filter((c) => c.giveWay && c.point[0] === -108);
  assert.deepEqual(
    bars.map((c) => c.point[1]).sort((a, b) => a - b),
    [0, 60],
  );
  for (const {
    road,
    point: [, z],
  } of bars) {
    const half = roadWidth(road) / 2;
    assert.ok(height(cycle, [-109.5, z])! < 0.03);
    assert.ok(height(dashes, [-109.33, z - 0.44])! > 0.03);
    for (const x of [-110.4, -108.6]) {
      assert.ok(height(dashes, [x, z - half + 0.5]));
      assert.equal(height(dashes, [x, z - half + 1]), undefined);
      assert.ok(height(cycle, [x, z + half])! > 0.12);
    }
  }
  for (let i = 0; i < dashes.length; i += 3) {
    const x = dashes[i]!,
      z = dashes[i + 2]!;
    assert.ok(x >= -110.5 && x <= -108.5);
    assert.ok(Math.abs(dashes[i + 1]! - height(cycle, [x, z])! - 0.012) < 1e-6);
  }
});
