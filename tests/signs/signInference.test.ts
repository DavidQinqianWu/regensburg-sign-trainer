import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import {
  candidateMarker,
  inferSigns,
  inferredMarkers,
} from "#core/algorithms/signs/signInference.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const model = approachMap(city, traffic);
test("A 93 entry candidates require a mainline connection and never invent a numeric limit", () => {
  const entry = model.junctions.at(16956896, 6)!;
  const exit = model.junctions.at(365968092, 1)!;
  const potential = inferSigns(entry, []);
  assert.deepEqual(
    potential.map((c) => c.code),
    ["330.1"],
  );
  assert.deepEqual(inferSigns({ ...entry, exits: [] }, []), []);
  assert.deepEqual(inferSigns(exit, []), []);
  assert.deepEqual(inferSigns(entry, [candidateMarker(potential[0]!)]), []);
});
test("residential no-sign and side street variants stay training-only", () => {
  const j = model.junctions.at(5122446, 0, true)!;
  assert.deepEqual(inferSigns(j, []), []);
  assert.deepEqual(inferSigns(j, [], "exam"), []);
  assert.equal(inferSigns(j, [], "training")[0]?.code, null);
  const main = {
    ...j,
    exits: j.exits.map((e) => ({
      ...e,
      road: { ...e.road, rules: { priority_road: "designated" } },
    })),
  };
  assert.equal(inferSigns(main, [], "training")[0]?.code, "205");
});
test("ring pairs retain observed faces, honor conflicting evidence and remain a separate overlay", () => {
  const j = model.junctions.at(1093640447, 0)!;
  const signs = inferSigns(j, []);
  assert.deepEqual(
    signs.map((s) => s.code),
    ["215"],
  ); // 205 already mapped on the approach
  const observed = {
    ...candidateMarker(signs[0]!),
    direction: "manual" as const,
  };
  assert.deepEqual(inferSigns(j, [observed]), []);
  assert.deepEqual(inferSigns(j, [{ ...observed, code: "206" }]), []);
  const n = traffic.signs.length;
  const generated = inferredMarkers(model, traffic);
  assert.ok(generated.length > 0);
  assert.equal(new Set(generated.map((s) => s.id)).size, generated.length);
  assert.ok(
    generated.every(
      (s) =>
        s.inference?.source === "inferred" &&
        s.inference.basis &&
        s.inference.evidence.length,
    ),
  );
  assert.equal(traffic.signs.length, n);
});
