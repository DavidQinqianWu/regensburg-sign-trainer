import test from "node:test";
import assert from "node:assert/strict";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import type { Road } from "#core/data/roads.ts";
import {
  linkSigns,
  placeSign,
  representsControl,
} from "#core/algorithms/signs/signEvidence.ts";
import { osmSignStack, displayCode } from "#core/data/signs.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import type { Marker } from "#core/data/traffic.ts";
import roads from "../fixtures/driving-roads.json" with { type: "json" };

const city = roadNetwork({ roads: roads as Road[], heights: [] });
const stop: Marker = {
  id: "889740245273168",
  lat: 49.023968011852105,
  lng: 12.11766242980957,
  heading: null,
  observed: "2021-07-08T11:23:42.118Z",
  value: "regulatory--stop--g1",
  code: "206",
  candidateWay: null,
  offset: null,
  direction: "estimate",
};

test("the 2021 Mapillary STOP across Schwabelweiser Weg keeps both candidates", () => {
  const marker = { ...stop, ...placeSign(city, stop) };
  linkSigns([marker], city.controls);
  assert.equal(marker.candidateWay, 148688857);
  const comparison = marker.match.controls.find((c) => c.node === 3151780410)!;
  assert.equal(comparison.way, 1194469971);
  assert.ok(comparison.distance < 7);
  assert.equal(comparison.angle, 105);
  assert.equal(comparison.reason, "road");
  assert.equal(representsControl(marker, 3151780410, 1194469971), false);
});

const road: Road = {
  id: 1,
  name: "North",
  lanes: 2,
  forward: 2,
  marked: true,
  points: [
    [0, 15],
    [0, 0],
    [0, -15],
  ],
  nodeIds: [5, 6, 7],
  controls: [{ index: 1, node: 6, stop: true, reverse: false }],
};
const net = roadNetwork({ roads: [road], heights: [] });
test("coincident records need the same approach, class and dated directional evidence", () => {
  const point = {
    ...stop,
    lat: 49.028,
    lng: 12.13 + 3.7 / 72945,
    heading: 0,
    observed: "2026-03-01T00:00:00Z",
  };
  const known: Marker = {
    ...point,
    ...placeSign(net, point),
    direction: "feature",
  };
  for (const [changes, reason] of [
    [{}, "consistent"],
    [{ observed: null }, "undated"],
    [{ observed: stop.observed }, "historical"],
    [{ code: "205" }, "category"],
    [{ direction: "camera" }, "uncertain"],
    [{ direction: "unknown", heading: null }, "heading"],
    [{ heading: 180 }, "heading"],
  ] as const) {
    const marker = structuredClone({ ...known, ...changes });
    linkSigns([marker, { ...known, code: "253", id: "other" }], net.controls);
    assert.equal(marker.match!.controls[0]!.reason, reason);
    assert.equal(representsControl(marker, 6, 1), reason === "consistent");
  }
  assert.equal(placeSign(net, { ...point, heading: 180 }).candidateWay, null);
});
test("lane indices require explicit matching lane evidence", () => {
  const sign = { ...stop, id: "osm-6", lat: 49.028, lng: 12.13 };
  assert.equal(placeSign(net, sign).match.lanes, null);
  const match = placeSign(net, sign, {
    direction: "forward",
    laneSigns: "|DE:206",
    value: "DE:206",
  });
  assert.deepEqual(match.match.lanes, [1]);
});
test("stacks retain all plates and speed faces use explicit regulatory values", () => {
  assert.equal(displayCode("warning--road-narrows-left--g1", null), "121-20");
  assert.equal(displayCode("warning--road-narrows-right--g1", null), "121-10");
  assert.deepEqual(osmSignStack("DE:240,1000-31,1022-11"), [
    "240",
    "1000-31",
    "1022-11",
  ]);
  assert.deepEqual(osmSignStack("DE:1004-30[100];DE:205"), [
    "205",
    "1004-30[100]",
  ]);
  assert.deepEqual(osmSignStack("DE:274[30]"), ["274-30"]);
  assert.equal(
    displayCode("regulatory--maximum-speed-limit-130--g1", null),
    "274-130",
  );
  assert.equal(
    displayCode("complementary--maximum-speed-limit-15--g1", null),
    null,
  );
  for (const code of ["253", "237", "274-130", "274-5"])
    assert.ok(supportedFace(code));
  assert.ok(!supportedFace("274-unknown"));
});
test("supplement association requires one plausible parent in the same capture window", () => {
  const main = { ...stop, ...placeSign(city, stop) };
  const extra = {
    ...structuredClone(main),
    id: "2",
    code: null,
    value: "complementary--distance--g1",
  };
  const older = { ...structuredClone(extra), id: "3", observed: "2018-01-01" };
  linkSigns([main, extra, older], []);
  assert.equal(extra.match.supplementOf, main.id);
  assert.equal(older.match.supplementOf, undefined);
});
