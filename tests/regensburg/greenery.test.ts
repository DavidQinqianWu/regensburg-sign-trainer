import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { clamp } from "#core/algorithms/roads/geometry.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import type { Point } from "#core/data/roads.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { createGreeneryPlan, headroom, treeShapes, type Tree } from "#core/regensburg/greenery.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { heightOn } from "#core/regensburg/surface.ts";
import { packLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { waterLevel } from "#core/regensburg/terrain.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const { surface, net, terrain, city } = map;

// Its own data, so that a new import cannot change what is tested. The
// square wood lies across real streets near the TÜV, the wide one is large
// enough to hold whole tiles.
const square: Point[] = [[-600, -500], [200, -500], [200, 300], [-600, 300]];
const triangle: Point[] = [[400, -900], [900, -900], [400, -400]];
const house: Point[] = [[-320, -90], [-260, -90], [-260, -40], [-320, -40]];
const trees: Point[] = [];
// Trees on and beside every street of the area, many of them in the way.
for (const road of city.roads)
  for (const [i, p] of road.points.entries())
    if (Math.abs(p[0]) < 900 && Math.abs(p[1]) < 900) trees.push([Math.round(p[0] * 10 + (i % 5) * 17) / 10, Math.round(p[1] * 10 + (i % 3) * 23) / 10]);
const source: SurroundingsSource = {
  timestamp: "",
  buildings: [[1, 2, 0, 0, "", packLine(house)]],
  trees,
  rows: [packLine([[-900, 200], [900, 260]])],
  woods: [packLine(square), packLine(triangle)],
  walls: [[1, packLine([[-900, 100], [900, 140]])], [2, packLine([[-500, -700], [-500, 700]])]],
  landmarks: [],
};
const plan = createGreeneryPlan(map, source);
const span = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5];
const times: number[] = [];
const tiles = span.flatMap((i) =>
  span.map((j) => {
    const start = performance.now();
    const tile = plan.build(i, j);
    times.push(performance.now() - start);
    return { i, j, ...tile };
  }),
);
const all = tiles.flatMap((t) => t.trees);
const count = (origin: Tree["origin"]) => all.filter((t) => t.origin === origin).length;

function gaps([x, z]: Point) {
  return surface
    .near(x, z)
    .filter((s) => !s.road.tunnel && !s.road.bridge)
    .map((s) => {
      const along = clamp((x - s.x) * s.ux + (z - s.z) * s.uz, 0, s.length);
      return { gap: Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) - roadWidth(s.road) / 2, y: heightOn(s, along), road: s.road };
    });
}
function toLine([x, z]: Point, a: Point, b: Point) {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}

test("mapped trees, rows and woods all grow", () => {
  assert.ok(count("single") > 300, "single " + count("single"));
  assert.ok(count("row") > 80, "row " + count("row"));
  assert.ok(count("wood") > 3000, "wood " + count("wood"));
  assert.ok(tiles.some((t) => t.moved > 0) && tiles.some((t) => t.dropped.road > 0));
});

test("no trunk stands on a carriageway, a path, in a house or in the river", () => {
  const paths = (city.paths ?? []).flatMap((path) => path.points.slice(1).map((b, i) => ({ a: path.points[i]!, b, half: path.width / 2 })));
  for (const { p } of all) {
    const near = gaps(p).sort((a, b) => a.gap - b.gap)[0];
    assert.ok(!near || near.gap > 0.4, "on road at " + p);
    if (near && near.gap < 14) assert.ok(!net.paved!(p, near.road), "on asphalt at " + p);
    assert.equal(waterLevel(terrain, p), undefined);
    assert.ok(!(p[0] > -320 && p[0] < -260 && p[1] > -90 && p[1] < -40), "in the house");
  }
  for (const { a, b, half } of paths) {
    const [x, z] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const reach = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2 + half;
    if (Math.abs(x) > 1100 || Math.abs(z) > 1100) continue;
    for (const { p } of all) if (Math.abs(p[0] - x) < reach && Math.abs(p[1] - z) < reach) assert.ok(toLine(p, a, b) > half + 0.3, "on a path at " + p);
  }
});

test("crowns leave headroom above the carriageway and stay clear of bridges", () => {
  let over = 0;
  for (const t of all) {
    const base = t.y + t.height * treeShapes[t.shape].clear;
    for (const { gap, y } of gaps(t.p))
      if (gap < t.radius) {
        over++;
        assert.ok(base >= y + headroom - 0.05, t.shape + " at " + t.p);
      }
  }
  assert.ok(over > 100);
  let beside = 0;
  for (const { p, radius } of all)
    for (const s of surface.near(...p)) {
      if (!s.road.bridge) continue;
      const along = clamp((p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz, 0, s.length);
      const gap = Math.hypot(p[0] - s.x - along * s.ux, p[1] - s.z - along * s.uz) - s.half;
      if (gap < 12) beside++;
      assert.ok(gap > radius + 1.5, "through a bridge at " + p);
    }
  assert.ok(beside > 0);
});

test("wood trees stand inside their outline and never pile up at tile borders", () => {
  for (const { p, origin } of all) {
    if (origin !== "wood") continue;
    const [x, z] = p;
    const inSquare = x > -600.1 && x < 200.1 && z > -500.1 && z < 300.1;
    const inTriangle = x > 399.9 && z > -900.1 && x - 400 + (z + 900) < 500.2;
    assert.ok(inSquare || inTriangle, "outside at " + p);
  }
  // Grown trees keep their distance across the borders too.
  const cells = new Map<string, Point[]>();
  for (const { p, origin, height } of all) {
    if (origin !== "wood" || height < 8) continue;
    const [u, v] = p.map((n) => Math.floor(n / 4)) as Point;
    for (let a = u - 1; a <= u + 1; a++)
      for (let b = v - 1; b <= v + 1; b++) for (const q of cells.get(a + ":" + b) ?? []) assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) > 2, "twice at " + p);
    cells.set(u + ":" + v, [...(cells.get(u + ":" + v) ?? []), p]);
  }
  assert.equal(new Set(all.map((t) => t.p.join())).size, all.length);
});

test("each tile keeps to its own ground and looks the same every time", () => {
  for (const t of tiles) for (const { p } of t.trees) for (const [n, k] of [[p[0], t.i], [p[1], t.j]] as const) assert.ok(n > k * tileSize - 4.1 && n < (k + 1) * tileSize + 4.1);
  const again = createGreeneryPlan(map, source);
  for (const t of tiles.toReversed().slice(0, 60)) assert.deepEqual(again.build(t.i, t.j).trees, t.trees);
});

test("walls and hedges open where a road crosses them", () => {
  const pieces = tiles.flatMap((t) => t.walls);
  assert.ok(pieces.length > 300);
  for (const w of pieces) {
    assert.ok(w.kind === "city" ? w.ha === 5 : w.ha > 1.3 && w.ha < 1.7);
    for (const p of [w.a, w.b]) assert.ok(gaps(p).every(({ gap }) => gap > 0.2), "wall on the road at " + p);
  }
  assert.equal(new Set(pieces.map((w) => w.a.join() + w.kind)).size, pieces.length);
});

test("a tile is planned quickly even inside a wood", () => {
  const mean = times.reduce((a, b) => a + b) / times.length;
  // Generous, as test machines are slow and busy.
  assert.ok(mean < 25, mean.toFixed(1) + " ms");
});
