import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { drawnRoad } from "#core/regensburg/drawnRoad.ts";
import { createNamePlan, signalPoles } from "#core/regensburg/nameSigns.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const source = JSON.parse(readFileSync("public/surroundings.json", "utf8"));
const roads = new Map(map.city.roads.map((r) => [r.id, r]));
const posts: { p: Point; y: number; what: string }[] = [];
for (const s of map.traffic.signs) {
  const road = roads.get(s.candidateWay!)!,
    p = mapPoint(s);
  if (s.code !== "222" || !map.mesher.onRefuge(p)) posts.push({ p, y: map.net.height(p, road), what: "sign " + s.id });
}
for (const c of map.net.controls)
  for (const { p } of signalPoles(map.net, c)) posts.push({ p, y: map.net.height(p, c.road), what: "signal " + c.road.name });
const plan = createNamePlan(map, source);
for (const [i, j] of plan.tiles()) {
  const { poles, boards } = plan.tile(i, j)!;
  for (const { p, y, plates } of poles) posts.push({ p, y, what: "name " + plates[0]!.name });
  for (const { p, y, name } of boards) posts.push({ p, y, what: "board " + name });
}

// Test against the drawn asphalt itself, not the formula that placed them.
test("no sign, signal or board stands on the drawn carriageway", () => {
  const drawn = drawnRoad(map.mesher);
  const wrong = posts.filter(({ p, y }) => drawn(p, y)).map(({ what }) => what);
  assert.ok(posts.length > 9000);
  assert.deepEqual(wrong, []);
});
test("a keep-right sign only stands on a drawn island or beside the road", () => {
  for (const s of map.traffic.signs) if (s.code === "222") assert.ok(map.mesher.onRefuge(mapPoint(s)) || !map.net.paved!(mapPoint(s), roads.get(s.candidateWay!)), s.id);
});
