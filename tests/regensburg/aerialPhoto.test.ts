import assert from "node:assert/strict";
import test from "node:test";
import { coverGrid, coverIn, findTrees, pixelsIn, roofColour, tilePicture } from "#core/regensburg/aerialPhoto.ts";
import type { Point } from "#core/data/roads.ts";

// A drawn 40 m sample at 25 cm a pixel: lawn, a car park, a gabled roof with
// a shadow and three trees.
const size = 168 * 4;
let seed = 5;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const data = new Uint8Array(size * size * 4);
const [i, j] = [-20, 12];
const [x0, z0] = [i * 160 - 4, j * 160 - 4];
const crowns: [number, number, number][] = [[20, 20, 4], [40, 22, 3], [60, 70, 2]];
for (let v = 0; v < size; v++)
  for (let u = 0; u < size; u++) {
    const [x, z] = [(u + 0.5) / 4, (v + 0.5) / 4];
    let c = [112, 128, 84];
    let noise = 6;
    if (x > 80 && x < 110 && z > 20 && z < 50) [c, noise] = [[140, 139, 137], 8];
    if (x > 100 && x < 116 && z > 80 && z < 90) [c, noise] = [z < 85 ? [92, 50, 40] : [176, 96, 74], 5];
    if (x > 100 && x < 116 && z >= 77 && z <= 80) [c, noise] = [[38, 40, 44], 3];
    if (crowns.some(([a, b, r]) => Math.hypot(x - a, z - b) < r)) [c, noise] = [[66, 88, 48], 60];
    const n = (random() - 0.5) * noise;
    data.set([...c.map((k) => Math.max(0, k + n)), 255], (v * size + u) * 4);
  }
const photo = tilePicture(i, j, { width: size, height: size, data });
const box = (x: number, z: number, w: number, h: number): Point[] => [[x, z], [x + w, z], [x + w, z + h], [x, z + h]].map(([a, b]) => [x0 + a!, z0 + b!]);

test("pixels inside an outline keep their distance from its edge", () => {
  assert.equal(pixelsIn(photo, box(10, 10, 4, 6)).length, 4 * 6 * 16);
  assert.equal(pixelsIn(photo, box(10, 10, 4, 6), 1).length, 2 * 4 * 16);
  assert.equal(pixelsIn(photo, box(-50, -50, 10, 10)).length, 0);
});

test("a roof has the colour of its sunny side", () => {
  const roof = roofColour(pixelsIn(photo, box(100, 80, 16, 10), 0.8))!;
  const [r, g, b] = [0, 2, 4].map((k) => parseInt(roof.colour.slice(k, k + 2), 16)) as [number, number, number];
  assert.ok(Math.abs(r - 176) < 12 && Math.abs(g - 96) < 12 && Math.abs(b - 74) < 12, roof.colour);
  assert.ok(roof.share > 0.9);
  // An outline that is a little off takes in shadow and lawn, but no colour of them.
  const moved = roofColour(pixelsIn(photo, box(99, 78.5, 16, 10), 0.8))!;
  assert.ok(parseInt(moved.colour.slice(0, 2), 16) > 150, moved.colour);
  assert.equal(roofColour([]), undefined);
});

test("crowns, lawn and car park differ", () => {
  const grid = coverGrid(photo);
  assert.ok(coverIn(photo, box(17, 17, 6, 6), grid)!.trees > 0.95);
  assert.ok(coverIn(photo, box(5, 100, 40, 40), grid)!.lawn > 0.98);
  assert.ok(coverIn(photo, box(82, 22, 26, 26), grid)!.bare > 0.98);
  assert.equal(coverIn(photo, box(-50, -50, 10, 10), grid), undefined);
});

test("every tree is found once and in its place", () => {
  const trees = findTrees(photo);
  for (const [x, z, r] of crowns) {
    const near = trees.filter((t) => Math.hypot(t[0] - x0 - x, t[1] - z0 - z) < r + 1);
    assert.equal(near.length, 1, `${x} ${z}: ${near.length}`);
    assert.ok(Math.hypot(near[0]![0] - x0 - x, near[0]![1] - z0 - z) < 1);
    assert.ok(Math.abs(near[0]![2] - r) < 1.2);
  }
  assert.equal(trees.length, crowns.length);
});
