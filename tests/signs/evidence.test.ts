import test from "node:test";
import assert from "node:assert/strict";
import type { Marker } from "#core/data/traffic.ts";
import { signCounts, signDetails } from "#core/algorithms/signs/evidence.ts";

test("each collected sign counts once, conflicting associations keep their IDs", () => {
  const base: Marker = {
    id: "osm-1",
    lat: 49,
    lng: 12,
    code: "206",
    value: "DE:206",
    observed: null,
    heading: 80,
    direction: "feature",
    candidateWay: 4,
    offset: 2,
  };
  const conflict: Marker = {
    ...base,
    match: {
      segment: 0,
      reverse: false,
      lanes: [0],
      alternatives: [5, 6],
      controls: [],
    },
  };
  assert.deepEqual(
    signCounts([
      base,
      conflict,
      { ...base, direction: "estimate" },
      { ...base, heading: null, direction: "unknown" },
    ]),
    { 已匹配: 1, 待核查: 1, 朝向不明: 1, 候选冲突: 1 },
  );
  assert.match(signDetails(conflict), /其他候选道路 5、6/);
  assert.match(signDetails(conflict), /适用车道 1/);
});
