import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { RegensburgFile } from "#core/regensburg/build.ts";
import type { SouthSigns } from "#core/regensburg/southSigns.ts";

const read = (name: string) => JSON.parse(readFileSync("public/" + name, "utf8"));
const source = read("south-signs.json") as SouthSigns;
const { signs } = read("regensburg.json") as RegensburgFile;

test("photo signs south of the city database stand in the map with their own direction", () => {
  const byId = new Map(source.signs.map((s) => [s.id, s]));
  assert.ok(source.signs.every((s) => s.lat < 48.98 && s.image && s.seen));
  const placed = signs.filter((s) => byId.has(s.id));
  assert.ok(placed.length > 100, String(placed.length));
  for (const s of placed) {
    const from = byId.get(s.id)!;
    assert.equal(s.origin, "photo");
    assert.equal((s.stack ?? [s.code])[0], from.code);
    // A post turns with its road, so at a bend this is not the measured angle.
    assert.ok(Math.cos(((s.heading! - from.heading) * Math.PI) / 180) > 0.5, s.id);
    assert.ok(distance(mapPoint(s), mapPoint(from)) < 60, s.id);
  }
  // No inferred copy beside a photographed sign.
  for (const s of placed)
    for (const other of signs)
      if (other.origin === "inferred" && other.code === s.code && Math.cos(((other.heading! - s.heading!) * Math.PI) / 180) > 0.9)
        assert.ok(distance(mapPoint(s), mapPoint(other)) > 8, s.id + " " + other.id);
});
