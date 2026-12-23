import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { clamp, mapPoint } from "#core/algorithms/roads/geometry.ts";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import type { Point } from "#core/data/roads.ts";
import { loadSurroundings, openRegensburg } from "#core/regensburg/city.ts";
import { createGreeneryPlan, headroom } from "#core/regensburg/greenery.ts";
import { inside } from "#core/regensburg/outline.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { heightOn } from "#core/regensburg/surface.ts";
import { unpackLine } from "#core/regensburg/surroundings.ts";
import { waterLevel } from "#core/regensburg/terrain.ts";
import { unpackTrees, type TreesSource } from "#core/regensburg/trees.ts";

// The real file on the real map, every third tile along the whole drive.
const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const { surface, net, terrain, city, traffic } = map;
const local = (async (name: string) => new Response(readFileSync("public/" + name))) as unknown as typeof fetch;
const source = (await loadSurroundings(local))!;
const file = JSON.parse(readFileSync("public/trees.json", "utf8")) as TreesSource;
const plan = createGreeneryPlan(map, source);
const tiles = file.tiles
  .filter((_, k) => k % 3 === 0)
  .map(([i, j, packed]) => {
    const start = performance.now();
    const tile = plan.build(i, j);
    return { i, j, measured: unpackTrees(i, j, packed), ...tile, ms: performance.now() - start };
  });
const all = tiles.flatMap((t) => t.trees);

const gaps = ([x, z]: Point) =>
  surface
    .near(x, z)
    .filter((s) => !s.road.tunnel)
    .map((s) => {
      const along = clamp((x - s.x) * s.ux + (z - s.z) * s.uz, 0, s.length);
      return { gap: Math.hypot(x - s.x - along * s.ux, z - s.z - along * s.uz) - roadWidth(s.road) / 2, y: heightOn(s, along), road: s.road };
    });

test("the file names its source and holds plausible plants", () => {
  assert.ok(file.source.includes("Bayerische Vermessungsverwaltung") && file.licence === "CC BY 4.0");
  const every = file.tiles.flatMap(([i, j, packed]) => unpackTrees(i, j, packed).map((t) => ({ ...t, i, j })));
  assert.ok(every.length > 10000);
  for (const t of every) {
    assert.ok(t.height >= 0.9 && t.height <= 45 && t.radius >= 0.3 && t.radius < 14, JSON.stringify(t));
    assert.ok(t.x >= t.i * tileSize && t.x <= (t.i + 1) * tileSize && t.z >= t.j * tileSize && t.z <= (t.j + 1) * tileSize);
    assert.match(file.colours[t.colour]!, /^[0-9a-f]{6}$/);
  }
});

test("measured trees replace the mapped ones and most of them stand", () => {
  assert.ok(all.every((t) => t.origin === "measured"));
  const near = (deep: boolean) => tiles.reduce((n, t) => n + t.measured.filter((m) => m.kind !== "bush" && m.deep === deep).length, 0);
  const grown = all.filter((t) => t.shape !== "bush" && t.shape !== "shrub").length;
  assert.ok(grown > near(false) * 0.93, `${grown} of ${near(false)} outside woods`);
  assert.ok(grown <= near(false) + near(true));
  // Outside the measured tiles nothing changes.
  const { measured: _, ...mapped } = source;
  const old = createGreeneryPlan(map, mapped);
  for (const [i, j] of [[-10, 0], [0, -4], [3, 5]] as const) assert.deepEqual(plan.build(i, j).trees, old.build(i, j).trees);
});

test("no measured plant stands on a road, a path, in a house or in water", () => {
  const paths = (city.paths ?? []).flatMap((path) => path.points.slice(1).map((b, i) => ({ a: path.points[i]!, b, half: path.width / 2 })));
  const houses = source.buildings.map((b) => unpackLine(b[5]));
  for (const { i, j, trees } of tiles) {
    const close = (p: Point, by: number) => p[0] > i * tileSize - by && p[0] < (i + 1) * tileSize + by && p[1] > j * tileSize - by && p[1] < (j + 1) * tileSize + by;
    const [ways, rings] = [paths.filter(({ a, b }) => close(a, 90) || close(b, 90)), houses.filter((h) => close(h[0]!, 150))];
    for (const { p } of trees) {
      for (const { gap, road } of gaps(p)) {
        assert.ok(gap > 0.3, "on road at " + p);
        if (gap < 14 && !road.bridge) assert.ok(!net.paved!(p, road), "on asphalt at " + p);
      }
      assert.equal(waterLevel(terrain, p), undefined);
      for (const { a, b, half } of ways) {
        const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
        const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        assert.ok(Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz) > half + 0.3, "on a path at " + p);
      }
      assert.ok(!rings.some((ring) => inside(ring, p)), "in a house at " + p);
    }
  }
});

test("crowns over the carriageway leave headroom, those beside a bridge keep off it", () => {
  let over = 0;
  for (const t of all)
    for (const { gap, y, road } of gaps(t.p)) {
      if (road.bridge) assert.ok(gap > t.radius + 1.5, "through a bridge at " + t.p);
      else if (gap < t.radius) {
        over++;
        assert.ok(t.y + t.base >= y + headroom - 0.05, `${t.shape} at ${t.p}`);
      }
    }
  assert.ok(over > 100, over + " crowns hang over a street");
});

test("signs stay free of leaves", () => {
  const signs = traffic.signs.map(mapPoint);
  for (const t of all) for (const q of signs) if (Math.abs(q[0] - t.p[0]) < 8) assert.ok(t.base >= 3.35 || Math.hypot(q[0] - t.p[0], q[1] - t.p[1]) > t.radius, "sign in a crown at " + q);
});

test("a measured tile is planned quickly and does not hold too much", () => {
  const mean = tiles.reduce((n, t) => n + t.ms, 0) / tiles.length;
  assert.ok(mean < 60, mean.toFixed(1) + " ms");
  assert.ok(Math.max(...tiles.map((t) => t.trees.length)) < 700);
});
