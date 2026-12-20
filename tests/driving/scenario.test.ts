import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import { createScenario } from "#core/algorithms/driving/scenario.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const { version } = JSON.parse(readFileSync("public/snapshot.json", "utf8"));
const model = approachMap(city, traffic);
test("the same training seed reproduces the same real site, overlay and conflict", () => {
  const before = JSON.stringify(traffic.signs);
  for (const kind of ["right-before-left", "roundabout", "merge"] as const) {
    const config = { kind, version, seed: 1 };
    const a = createScenario(model, traffic, config);
    assert.deepEqual(createScenario(model, traffic, config), a);
    assert.equal(a.decision, "wait");
    const other = a.conflict!;
    assert.equal(
      model.junctions.edge(other.way, other.segment, other.reverse)?.to,
      a.node,
    );
    assert.equal(
      createScenario(model, traffic, { ...config, seed: 2 }).decision,
      "clear",
    );
  }
  assert.equal(JSON.stringify(traffic.signs), before);
});
test("road works include advance warning, an explicit narrowing and a return to the mapped limit", () => {
  const s = createScenario(model, traffic, { kind: "works", version, seed: 1 });
  assert.deepEqual(
    s.signs.map((s) => s.code),
    ["123", "274-30", "121-20", "274-50"],
  );
  assert.ok(s.endsAt! > s.startsAt!);
  assert.ok(
    s.signs.every(
      (s) => s.inference?.source === "simulated" && s.candidateWay === 11843185,
    ),
  );
});
