import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { distance, move } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { loadLandscape, openRegensburg } from "#core/regensburg/city.ts";
import { drawnRoad } from "#core/regensburg/drawnRoad.ts";
import { areaKinds, createLandUse, packLine, withoutLandscape, type LandscapeSource } from "#core/regensburg/landscape.ts";
import { createLandscapePlan, type LandscapeTile } from "#core/regensburg/landscapePlan.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { readLandscape, type Raw } from "../../scripts/import/readLandscape.ts";

const read = (name: string) => JSON.parse(readFileSync("public/" + name, "utf8"));
const map = openRegensburg(read("regensburg.json"));
const source: LandscapeSource = read("landscape.json");
const surroundings: SurroundingsSource = read("surroundings.json");
const plan = createLandscapePlan(map, source, surroundings);
const all: { [K in keyof LandscapeTile]: LandscapeTile[K] } = { boards: [], towns: [], barriers: [], ribbons: [], things: [], spans: [], canopies: [], solar: [] };
for (const [i, j] of plan.tiles()) for (const [k, list] of Object.entries(plan.tile(i, j)!)) (all[k as keyof LandscapeTile] as unknown[]).push(...list);

// Test against the drawn asphalt itself, not the formula that placed them.
test("no post, panel, barrier, mast or pillar stands on the drawn carriageway", () => {
  const drawn = drawnRoad(map.mesher);
  const spots: { p: Point; y: number; what: string }[] = [];
  for (const b of all.boards) if (b.posts) for (const k of [-0.5, 0, 0.5]) spots.push({ p: move(b.p, b.yaw, 0, k * b.width), y: b.y, what: "board " + b.way });
  for (const t of all.towns) if (t.post) for (const k of [-0.5, 0, 0.5]) spots.push({ p: move(t.p, t.yaw, 0, k * t.width), y: t.y, what: "town " + t.name });
  for (const b of all.barriers) spots.push({ p: b.a, y: b.ya, what: b.kind }, { p: b.b, y: b.yb, what: b.kind });
  for (const t of all.things) if (t.kind !== "gantry" && t.kind !== "portal") spots.push({ p: t.p, y: t.y, what: t.kind });
  for (const c of all.canopies) for (const p of c.posts) spots.push({ p, y: c.y, what: "pillar" });
  for (const s of all.solar) spots.push({ p: s.p, y: s.y, what: "solar" });
  assert.ok(spots.length > 5000);
  assert.deepEqual(spots.filter(({ p, y }) => drawn(p, y)).map(({ what, p }) => what + " " + p), []);
});

test("signposts stand right of the road, before the way they announce", () => {
  const roads = new Map(map.city.roads.map((r) => [r.id, r]));
  const posted = all.boards.filter((b) => b.posts);
  assert.ok(posted.length >= 30);
  for (const b of posted) {
    const road = roads.get(b.way)!;
    const start = [road.points[0]!, road.points.at(-1)!].sort((a, c) => distance(a, b.p) - distance(c, b.p))[0]!;
    assert.ok(distance(start, b.p) < 145, `${b.way} is ${distance(start, b.p)} m away`);
    assert.ok(b.up - b.height / 2 > 1.4, "room below " + b.way);
  }
});
test("the motorway is signed in blue and the exits of the B 16 in yellow", () => {
  const lead = (way: number) => all.boards.filter((b) => b.way === way);
  const munich = lead(30169342);
  assert.equal(munich.length, 1);
  assert.deepEqual([munich[0]!.tone, munich[0]!.panel.refs, munich[0]!.panel.to, munich[0]!.inferred], ["blue", ["A 93"], ["München"], false]);
  const abbach = lead(159255690);
  assert.deepEqual(abbach.map((b) => [b.tone, b.panel.to, b.inferred]), [["yellow", ["Bad Abbach"], true]]);
});
test("a town sign that the map already shows gets its mapped name", () => {
  const names = all.towns.filter((t) => !t.post).map((t) => `${t.name} ${t.leaving ? 311 : 310}`);
  for (const name of ["Pentling 310", "Pentling 311", "Bad Abbach 310", "Bad Abbach 311", "Großberg 310"]) assert.ok(names.includes(name), name);
});

test("canopies and tall barriers replace the shapes drawn before", () => {
  const rest = withoutLandscape(surroundings, source);
  assert.ok(surroundings.buildings.length - rest.buildings.length >= 15);
  assert.ok(surroundings.walls.length - rest.walls.length >= 8);
  assert.equal(rest.trees, surroundings.trees);
});
test("the smallest outline decides the use of the ground", () => {
  const square = (r: number): number[] => packLine([[-r, -r], [r, -r], [r, r], [-r, r]]);
  const use = createLandUse({ ...source, areas: [[areaKinds.indexOf("field"), square(100)], [areaKinds.indexOf("tarmac"), square(10)]] });
  assert.equal(use([0, 0])?.kind, "tarmac");
  assert.equal(use([50, 0])?.kind, "field");
  assert.equal(use([150, 0]), undefined);
});
test("lane texts are grouped and an exit without text leads to its first town", () => {
  const node = (id: number, lat: number, lon: number, tags = {}): Raw => ({ type: "node", id, timestamp: "", lat, lon, tags });
  const way = (id: number, nodes: number[], tags: Record<string, string>): Raw => ({ type: "way", id, timestamp: "", nodes, tags });
  const { directions } = readLandscape(
    [
      node(1, 48.95, 12.05), node(2, 48.951, 12.05), node(3, 48.952, 12.05), node(4, 48.9515, 12.051), node(5, 48.9515, 12.053, { traffic_sign: "city_limit", name: "Graßlfing" }),
      way(10, [1, 2], { highway: "trunk", ref: "B 16" }), way(11, [2, 3], { highway: "trunk", ref: "B 16" }), way(12, [2, 4], { highway: "trunk_link", oneway: "yes" }), way(13, [4, 5], { highway: "tertiary" }),
      way(14, [1, 3], { highway: "motorway", "destination:lanes": "Hof;Weiden|Hof;Weiden|Passau", "destination:ref:lanes": "A 93|A 93|A 3" }),
    ],
    () => 0,
  );
  assert.deepEqual(directions, [
    { way: 12, panels: [{ to: ["Graßlfing"], refs: [] }], inferred: true },
    { way: 14, panels: [{ to: ["Hof", "Weiden"], refs: ["A 93"], lanes: 2 }, { to: ["Passau"], refs: ["A 3"], lanes: 1 }], overhead: true },
  ]);
});
test("the trainer works without the landscape file", async () => {
  assert.equal(await loadLandscape(async () => new Response("", { status: 404 })), undefined);
});
