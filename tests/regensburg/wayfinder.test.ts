import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { distance } from "#core/algorithms/roads/geometry.ts";
import type { DirectedEdge } from "#core/algorithms/roads/routing.ts";
import type { Point } from "#core/data/roads.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { bus16In, bus16Out, type Journey } from "#core/regensburg/journeys.ts";
import { landmarkGuide } from "#core/regensburg/landmarkGuide.ts";
import { places, placeStart } from "#core/regensburg/places.ts";
import { createWayfinder, type Directions } from "#core/regensburg/wayfinder.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const { net, model } = map;
const ends = ({ road, i, reverse }: DirectedEdge): [Point, Point] =>
  reverse ? [road.points[i + 1]!, road.points[i]!] : [road.points[i]!, road.points[i + 1]!];
const startOf = (id: string) => {
  const s = placeStart(net, id)!;
  return model.junctions.edge(s.way, s.segment, s.reverse)!;
};
const journeys: [string, Journey][] = [["bus16", bus16In], ["station", bus16Out]];

for (const [id, journey] of journeys)
  test(`the directions from "${id}" follow the bus past every stop`, () => {
    assert.equal(places.find((p) => p.id === id)!.journey, journey);
    const way = createWayfinder(map, journey);
    assert.deepEqual(way.stops.map((s) => s.name), journey.stops.map((s) => s[0]));
    assert.ok(way.stops.every((s, k) => !k || s.left < way.stops[k - 1]!.left));
    const passed = new Set<string>();
    const said: string[] = [];
    let left = Infinity;
    for (let edge: DirectedEdge | undefined = startOf(id); edge; edge = way.next(edge)) {
      const [a, b] = ends(edge);
      const g: Directions = way.guide(a, edge, 100)!;
      assert.ok(g.left <= left && g.left < 13_000, "the goal comes closer");
      left = g.left;
      assert.equal(g.path[0], a);
      if (g.stop) passed.add(g.stop.name);
      const text = g.direction.replace(/^.* 后|^现在/, "");
      if (text !== said.at(-1)) said.push(text);
      // Only the first metres in front of the station are not on the bus route.
      if (id === "bus16" || left < 11_500) assert.ok(journey.ways.includes(edge.road.id), `${edge.road.id} ${edge.road.name}`);
      assert.ok(distance(a, b) < 1000);
    }
    assert.ok(left < 100);
    assert.equal(said.at(-1), "到达 " + journey.goal);
    // The first stop may already be behind the car.
    assert.ok(passed.size >= journey.stops.length - 2, [...passed].join());
    const turns = said.filter((t) => /转|环岛|靠/.test(t));
    assert.ok(turns.length > 7 && turns.length < 20, turns.join(" / "));
  });

test("directions name turns, exits and streets", () => {
  const way = createWayfinder(map, bus16In);
  const said = new Set<string>();
  for (let edge: DirectedEdge | undefined = startOf("bus16"); edge; edge = way.next(edge)) said.add(way.guide(ends(edge)[0], edge, 50)!.direction.replace(/^.* 后|^现在/, ""));
  for (const text of ["右转，进入 Kaiser-Heinrich-II.-Straße", "左转，进入 Heinrichstraße", "进环岛，第 2 个出口驶出，进入 Augsburger Straße", "右转，进入 Fritz-Fend-Straße"]) assert.ok(said.has(text), text);
});

test("a wrong turn needs no new search, and the way leads back", () => {
  const way = createWayfinder(map, bus16In);
  // On the B 16, past the exit to Graßlfing.
  const missed = model.graph.edges.find((e) => e.road.name === "B 16" && !bus16In.ways.includes(e.road.id) && way.knows(e) && ends(e)[0][1] < 7300 && ends(e)[0][1] > 6500)!;
  const g = way.guide(ends(missed)[0], missed, 80)!;
  assert.equal(g.stop, undefined, "no stop is announced away from the route");
  assert.ok(g.left > 4000 && g.left < 12_000);
  let edge: DirectedEdge | undefined = missed;
  while (edge && !bus16In.ways.includes(edge.road.id)) edge = way.next(edge);
  assert.ok(edge);
  // Inside a junction the car is on no street. The last one still counts.
  assert.equal(way.guide(ends(missed)[1], undefined, 80)!.direction, way.guide(ends(missed)[1], missed, 80)!.direction);
});

test("landmarks ahead are named with their side", () => {
  const guide = landmarkGuide({ landmarks: [[5, "Kirche St. Test", 20, -100], [2, "Tankstelle", -15, -60], [4, "Boutique", 5, -20], [2, "Weit weg", 0, -400], [5, "Hinten", 0, 50]] });
  assert.deepEqual(guide([0, 0], 0), { name: "Tankstelle", metres: 60, side: "left" });
  assert.deepEqual(guide([0, -70], 0), { name: "Kirche St. Test", metres: 30, side: "right" });
  assert.equal(guide([0, -200], 0)?.name, undefined);
});
