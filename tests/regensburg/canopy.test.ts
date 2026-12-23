import assert from "node:assert/strict";
import test from "node:test";
import { bushTop, findCrowns, type Canopy } from "#core/regensburg/canopy.ts";
import { chamfer } from "#core/regensburg/groundPhoto.ts";
import { packTrees, unpackTrees, type MeasuredTree } from "#core/regensburg/trees.ts";
import { palette } from "../../scripts/import/palette.ts";
import { describe } from "../../scripts/import/readTrees.ts";

// A garden of 60 m on the grid of the import, with everything in it that
// looks like a tree to a careless reader.
const [cells, cell] = [240, 0.25];
function garden() {
  const height = new Float32Array(cells * cells),
    green = new Uint8Array(cells * cells),
    walls = new Uint8Array(cells * cells);
  const each = (visit: (x: number, z: number, k: number) => void) => {
    for (let k = 0; k < height.length; k++) visit(((k % cells) + 0.5) * cell, (Math.floor(k / cells) + 0.5) * cell, k);
  };
  // Leaves are never smooth.
  const rough = (x: number, z: number) => 0.18 * Math.sin(x * 5.1) * Math.sin(z * 4.3);
  return {
    crown(cx: number, cz: number, h: number, r: number, cone = false) {
      each((x, z, k) => {
        const d = Math.hypot(x - cx, z - cz) / r;
        if (d >= 1) return;
        const y = cone ? h * (1 - 0.9 * d) : h * (0.45 + 0.55 * Math.sqrt(1 - d * d)) + rough(x, z);
        if (y > height[k]!) height[k] = y;
        green[k] = 2;
      });
    },
    box(x0: number, z0: number, x1: number, z1: number, h: number, leaves: boolean, house = false) {
      each((x, z, k) => {
        if (x < x0 || x > x1 || z < z0 || z > z1) return;
        height[k] = Math.max(height[k]!, h);
        if (leaves) green[k] = 2;
        if (house) walls[k] = 1;
      });
    },
    height,
    field: (): Canopy => ({ cells, cell, height, green, house: chamfer(Float32Array.from(walls, (w) => (w ? 0 : 1e6)), cells, cell) }),
  };
}
const near = <A extends { x: number; z: number }>(list: A[], x: number, z: number, by: number) => list.filter((t) => Math.hypot(t.x - x, t.z - z) < by);

test("single trees are found with their place, height and width", () => {
  const g = garden();
  const trees = [[10, 10, 12, 4], [30, 12, 6, 2.2], [48, 14, 20, 5.5], [12, 40, 4.2, 1.6]] as const;
  for (const [x, z, h, r] of trees) g.crown(x, z, h, r);
  const { crowns } = findCrowns(g.field());
  assert.equal(crowns.filter((c) => !c.bush).length, trees.length);
  for (const [x, z, h, r] of trees) {
    const [found] = near(crowns.filter((c) => !c.bush), x, z, 0.6);
    assert.ok(found, "nothing at " + x);
    assert.ok(Math.abs(found.height - h) < 0.6, `height ${found.height} instead of ${h}`);
    assert.ok(Math.abs(found.radius / r - 1) < 0.2, `radius ${found.radius} instead of ${r}`);
  }
});

test("trees that touch stay apart, and a crown with two tips stays whole", () => {
  const g = garden();
  g.crown(14, 20, 13, 4.2), g.crown(20.5, 20, 12, 4.2);
  g.crown(44, 20, 14, 5), g.crown(46, 20.5, 13.8, 5);
  const trees = findCrowns(g.field()).crowns.filter((c) => !c.bush);
  assert.equal(near(trees, 17, 20, 8).length, 2);
  assert.equal(near(trees, 45, 20, 8).length, 1);
});

test("houses, vehicles, lamp posts, wires and fields are no plants", () => {
  const g = garden();
  g.box(5, 5, 15, 14, 9, false, true); // House.
  g.box(14.9, 5, 15.8, 14, 7, false); // Its eaves.
  g.box(22, 8, 26.5, 9.8, 1.6, false); // Car.
  g.box(22, 14, 34, 16.5, 3.8, false); // Lorry.
  g.box(40, 10, 40.4, 10.4, 9, true); // Lamp post over a lawn.
  g.box(2, 30, 58, 30.3, 12, true); // Wire over a meadow.
  g.box(20, 36, 58, 58, 1.3, true); // Maize.
  const { crowns } = findCrowns(g.field());
  // A field may leave a few bushes along its edge, but not cover itself.
  assert.deepEqual(crowns.filter((c) => c.z < 35), []);
  assert.deepEqual(crowns.filter((c) => c.x > 24 && c.x < 54 && c.z > 40 && c.z < 54), []);
});

test("a hedge becomes a closed row of bushes", () => {
  const g = garden();
  g.box(10, 20, 40, 21, 1.8, true);
  const { crowns } = findCrowns(g.field());
  assert.ok(crowns.every((c) => c.bush && c.height > 1.4 && c.height <= bushTop && Math.abs(c.z - 20.5) < 0.7));
  const row = crowns.map((c) => c.x).sort((a, b) => a - b);
  assert.ok(row[0]! < 11.5 && row.at(-1)! > 38);
  row.slice(1).forEach((x, i) => assert.ok(x - row[i]! < 2.4, "gap at " + x));
});

test("conifers are told by their shape, and dark leaves are kept", () => {
  const g = garden();
  g.crown(15, 15, 16, 3.2, true), g.crown(40, 15, 14, 5);
  const field = g.field();
  // The round one is a copper beech without any green.
  field.green.forEach((g, k) => k % cells > 110 && g && (field.green[k] = 1));
  const { crowns, regions } = findCrowns(field);
  const colours = new Uint8Array(cells * cells * 3).map((_, k) => [80, 98, 78][k % 3]!);
  const seen = describe(crowns, regions, field.height, colours).filter((c) => !c.bush);
  assert.deepEqual(near(seen, 15, 15, 1).map((c) => c.conifer), [true]);
  assert.deepEqual(near(seen, 40, 15, 1.5).map((c) => c.conifer), [false]);
});

test("packing keeps every tree to the decimetre", () => {
  const trees: MeasuredTree[] = Array.from({ length: 300 }, (_, k) => ({
    x: -4480 + ((k * 37) % 1600) / 10,
    z: 3840 + ((k * 91) % 1600) / 10,
    height: 1 + (k % 250) / 10,
    radius: 0.5 + (k % 60) / 10,
    kind: (["leafy", "conifer", "bush"] as const)[k % 3]!,
    deep: k % 5 === 0,
    colour: k % 40,
  }));
  const packed = packTrees(-28, 24, trees);
  assert.ok(packed.every(Number.isInteger));
  const line = (t: MeasuredTree) => [t.x, t.z, t.height, t.radius].map((n) => n.toFixed(1)).join() + t.kind + t.deep + t.colour;
  assert.deepEqual(unpackTrees(-28, 24, packed).map(line).sort(), trees.map(line).sort());
  assert.ok(JSON.stringify(packed).length < trees.length * 24);
});

test("a palette keeps rare colours", () => {
  const many = Array.from({ length: 200 }, (_, k) => [90 + (k % 7), 110 + (k % 5), 70] as [number, number, number]);
  const { colours, nearest } = palette([...many, [130, 60, 60]], 6);
  assert.equal(colours.length, 6);
  assert.equal(colours[nearest([128, 61, 60])], "823c3c");
});
