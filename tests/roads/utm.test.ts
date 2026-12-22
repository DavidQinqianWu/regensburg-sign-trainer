import assert from "node:assert/strict";
import test from "node:test";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import { fromUtm, toUtm } from "#core/algorithms/roads/utm.ts";

// Computed with PROJ 9 (EPSG:25832 to EPSG:4258).
const pairs = [
  [726000, 5432000, 48.9994854028, 12.0900332369],
  [724512.345, 5430987.654, 48.990934443, 12.0691643824],
  [722222.22, 5424444.44, 48.9329846481, 12.0343326166],
  [500000, 5400000, 48.7530130054, 9],
  [691607.86, 5334760.38, 48.1372219276, 11.5755559897],
] as const;

test("UTM coordinates agree with PROJ in both directions", () => {
  for (const [east, north, lat, lng] of pairs) {
    const p = fromUtm(east, north);
    assert.ok(Math.abs(p.lat - lat) < 1e-8 && Math.abs(p.lng - lng) < 1e-8, JSON.stringify(p));
    const [e, n] = toUtm({ lat, lng });
    assert.ok(Math.hypot(e - east, n - north) < 0.001);
  }
});

test("a survey coordinate lands on the trainer's local metres", () => {
  const [x, z] = mapPoint(fromUtm(726000, 5432000));
  assert.ok(Math.abs(x - (12.0900332369 - 12.13) * 72945) < 0.01);
  assert.ok(Math.abs(z - (49.028 - 48.9994854028) * 111195) < 0.01);
});
