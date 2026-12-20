import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { approachMap, pilots } from "#core/algorithms/roads/approaches.ts";
import { bearing, move } from "#core/algorithms/roads/geometry.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

test("the five atlas starts reach their intended junctions on the published map", () => {
  const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    readFileSync("public/traffic.json", "utf8"),
  );
  const { junctions, branches, preview } = approachMap(city, traffic);
  const routes = pilots.map((p) => {
    const j = junctions.at(p.way, p.segment, p.reverse);
    assert.ok(j, p.title);
    return [j.kind, j.node, branches(j).map((x) => x.edge.road.id)];
  });
  assert.deepEqual(routes, [
    ["cross", 3140869116, [148688857, 894539605, 1194469971]],
    ["split", 2590470814, [240615971, 917025615]],
    ["roundabout", 491997315, [396955693, 289926631, 1243702906, 298600942]],
    ["motorway-entry", 1043345736, [308799832]],
    ["motorway-exit", 236182, [4051450, 119083320]],
  ]);
  assert.equal(junctions.edge(365968092, 1, true), undefined);
  assert.ok(junctions.edge(5098134, 1, false));
  const ramp = junctions.edge(5081264, 1)!;
  const a = ramp.road.points[1]!,
    b = ramp.road.points[2]!;
  assert.ok(preview(ramp)!.remaining(move(a, bearing(a, b), 4)) > 500);
});
