import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { practiceMap, practiceReference } from "../src/practiceMap.ts";
import { derivePracticeReference } from "../src/practiceReference.ts";
import { distance, mapPoint, type MapData } from "../src/roads.ts";
import type { Traffic } from "../src/traffic.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const ref = derivePracticeReference(city, traffic);

test("the packaged course matches the offline reference without presenting practice signs as observations", () => {
  const { version } = JSON.parse(readFileSync("public/snapshot.json", "utf8"));
  assert.deepEqual(
    practiceReference,
    { version, ...ref },
    "Run npm run data:practice to refresh the course",
  );
  const practice = practiceMap();
  const codes = new Set<string>();
  for (const marker of practice.traffic.signs) {
    assert.match(marker.id, /^practice-/);
    assert.equal(marker.observed, null);
    assert.equal(marker.direction, "manual");
    for (const code of marker.stack ?? [marker.code!]) {
      if (code === "merge-right" || code === "222") {
        assert.equal(marker.value, "practice:simulated");
        continue;
      }
      assert.ok(marker.value.includes(ref.signs[code]!.id));
      codes.add(code);
    }
  }
  assert.deepEqual(codes, new Set(Object.keys(ref.signs)));
});

test("reference measurements use connected OSM ways and a three-entry closed ring", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ref)), ref);
  assert.equal(ref.ring.entrances, 3);
  assert.equal(ref.ring.exits, 3);
  assert.equal(new Set(ref.ring.yieldNodes).size, 3);
  assert.equal(ref.ring.radius, 6.4);
  assert.equal(ref.block, 116);
  assert.equal(ref.yieldLink.to, ref.yield.junction);
  for (const link of [ref.blockLink, ref.yieldLink]) {
    const road = city.roads.find((r) => r.id === link.way)!;
    assert.equal(link.from, ref.signal.junction);
    assert.ok(ref.signal.exits.includes(link.way));
    const i = road.nodeIds!.indexOf(link.from),
      j = road.nodeIds!.indexOf(link.to);
    assert.ok(i >= 0 && j >= 0 && i !== j);
    let length = 0;
    for (let n = Math.min(i, j); n < Math.max(i, j); n++)
      length += distance(road.points[n]!, road.points[n + 1]!);
    assert.ok(Math.abs(link.metres - length) < 0.05);
  }
});
test("the six sign faces retain their source records independently of ring geometry", () => {
  assert.equal(Object.keys(ref.signs).length, 6);
  for (const [code, s] of Object.entries(ref.signs)) {
    const marker = traffic.signs.find((m) => m.id === s.id && m.code === code)!;
    assert.equal(s.direction, marker.direction);
    assert.equal(s.observed, marker.observed);
    assert.deepEqual(s.point, mapPoint(marker));
  }
  const a = ref.signs["205"]!,
    b = ref.signs["215"]!;
  assert.equal(a.way, b.way);
  assert.ok(distance(a.point, b.point) < 1);
  assert.ok(distance(a.point, ref.ring.centre) > 1000);
  assert.throws(
    () =>
      derivePracticeReference(city, {
        ...traffic,
        signs: traffic.signs.filter((s) => s.id !== b.id),
      }),
    /Missing practice sign 215/,
  );
});
