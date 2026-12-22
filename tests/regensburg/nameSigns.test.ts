import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { distance, local, mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { boardLines, createNamePlan, createSites, nameJunctions, streetName, type NameBoard } from "#core/regensburg/nameSigns.ts";
import { unpackLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Point } from "#core/data/roads.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const source: SurroundingsSource = JSON.parse(readFileSync("public/surroundings.json", "utf8"));
const plan = createNamePlan(map, source);
const tiles = plan.tiles().map(([i, j]) => plan.tile(i, j)!);
const poles = tiles.flatMap((t) => t.poles),
  boards = tiles.flatMap((t) => t.boards);
const signs = map.traffic.signs.map((s) => ({ p: mapPoint(s), yaw: ((s.heading ?? 0) * Math.PI) / 180 }));
const standing = boards.filter((b) => b.mount !== "plate");
const spots = [...poles, ...standing].map((s) => s.p);

function near<A extends { p: Point }>(items: A[]) {
  const cells = new Map<string, A[]>();
  const key = (x: number, z: number) => Math.floor(x / 40) + ":" + Math.floor(z / 40);
  for (const item of items) {
    const k = key(...item.p);
    cells.set(k, [...(cells.get(k) ?? []), item]);
  }
  return ([x, z]: Point) => [-40, 0, 40].flatMap((dx) => [-40, 0, 40].flatMap((dz) => cells.get(key(x + dx, z + dz)) ?? []));
}
const signsNear = near(signs);

// Measured afresh from the ways, without the helpers of the planner.
function edgeGap(p: Point) {
  let best = Infinity;
  for (const s of map.surface.near(...p)) {
    if (s.road.bridge || s.road.tunnel) continue;
    const [x, z] = [p[0] - s.x, p[1] - s.z];
    const along = Math.max(0, Math.min(s.length, x * s.ux + z * s.uz));
    best = Math.min(best, Math.hypot(x - along * s.ux, z - along * s.uz) - s.half);
  }
  return best;
}

test("nothing stands on a carriageway or a cycle path", () => {
  for (const p of spots) assert.ok(edgeGap(p) > 0, p.join());
  for (const pole of poles) assert.ok(edgeGap(pole.p) >= 0.45, pole.p.join());
  for (const b of boards) if (b.mount === "posts" || b.mount === "totem") assert.ok(edgeGap(b.p) >= 2.1, b.name + " " + edgeGap(b.p));
  const paths = near(
    (map.city.paths ?? []).filter((q) => q.kind !== "sidewalk").flatMap((q) =>
      q.points.slice(1).flatMap((b, i) => {
        const a = q.points[i]!;
        const n = Math.ceil(distance(a, b));
        return Array.from({ length: n + 1 }, (_, k) => ({ p: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n] as Point, half: q.width / 2 }));
      }),
    ),
  );
  for (const p of spots) for (const q of paths(p)) assert.ok(distance(p, q.p) > q.half, p.join());
});

test("traffic signs keep their distance and stay visible", () => {
  for (const p of spots)
    for (const s of signsNear(p)) {
      assert.ok(distance(p, s.p) >= 1.5, p.join());
      // Not between the sign and a driver 1 to 4 m to the left of it.
      const { ahead, right } = local(p, s.p, s.yaw);
      assert.ok(!(ahead < 0 && ahead > -30 && right > 0.13 * ahead - 0.1 && right < 0.3), p.join());
    }
});

test("a pole names two different streets that meet at its junction", () => {
  const streets = new Map<number, Set<string>>();
  for (const road of map.city.roads)
    for (const n of road.nodeIds!) {
      if (!streets.has(n)) streets.set(n, new Set());
      streets.get(n)!.add(streetName(road));
    }
  for (const { plates, node } of poles) {
    assert.equal(plates.length, 2);
    assert.notEqual(plates[0]!.name, plates[1]!.name);
    for (const { name, width } of plates) {
      assert.ok(name && streets.get(node)!.has(name));
      assert.ok(!/^(A|B|St|R) \d+$/.test(name), name);
      assert.ok(width >= 0.8 && width <= 2.1);
    }
  }
});

test("a pair of names is not repeated at the same junction", () => {
  const pairs = poles.map((pole) => ({ ...pole, pair: pole.plates.map((q) => q.name).sort().join("|") }));
  const close = near(pairs);
  for (const a of pairs) {
    const twins = close(a.p).filter((b) => b !== a && b.pair === a.pair && distance(a.p, b.p) < 30);
    // Large junctions have a second pole on another corner.
    assert.ok(twins.length <= 1, a.pair);
    for (const b of twins) assert.ok(distance(a.p, b.p) >= 10, a.pair);
  }
});

test("almost every junction of the city is signposted", () => {
  const { length } = nameJunctions(map);
  assert.ok(length > 1700 && length < 2600, String(length));
  assert.ok(poles.length > length * 0.95 && poles.length < length * 1.25, String(poles.length));
  assert.ok(new Set(poles.flatMap((p) => p.plates.map((q) => q.name))).size > 1200);
});

test("landmark boards are real names, spread out and outside of buildings", () => {
  const names = new Set(source.landmarks.map((l) => l[1]));
  for (const b of boards) assert.ok(names.has(b.name));
  assert.ok(boards.length > source.landmarks.length * 0.15);
  const free = boards.filter((b) => b.kind !== "bus");
  for (const [i, a] of free.entries())
    for (const b of free.slice(i + 1)) assert.ok(distance(a.p, b.p) > 6 && !(a.name === b.name && distance(a.p, b.p) < 40), a.name + " / " + b.name);
  const outlines = source.buildings.map((b) => unpackLine(b[5]));
  const inside = (p: Point) =>
    outlines.some((line) => {
      let hit = false;
      line.forEach((a, i) => {
        const b = line.at(i - 1)!;
        if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
      });
      return hit;
    });
  for (const s of [...poles, ...standing]) assert.ok(!inside(s.p), s.p.join());
  // A sign on a bracket reaches back to its facade.
  for (const b of boards) if (b.mount === "bracket") assert.ok(inside(move(b.p, b.yaw, 0, b.width / 2 + 0.4)), b.name);
});

test("a tile keeps its signs when it is built again", () => {
  const [i, j] = plan.tiles()[0]!;
  assert.equal(plan.tile(i, j), plan.tile(i, j));
  assert.equal(plan.tile(9999, 0), undefined);
  assert.ok(createSites(map, { ...source, buildings: [] }));
});

test("long names are cut into two readable lines", () => {
  assert.deepEqual(boardLines("Alnatura"), ["Alnatura"]);
  assert.deepEqual(boardLines("Messer Birzer GmbH"), ["Messer Birzer"]);
  assert.deepEqual(boardLines("Kolping Hotel Regensburg"), ["Kolping Hotel", "Regensburg"]);
  const long: NameBoard["lines"] = boardLines("Kirchengemeindeamt/Verwaltungsstelle des Evang.-Luth. Donaudekanats Regensburg");
  assert.ok(long.length === 2 && long.every((l) => l.length <= 24));
});
