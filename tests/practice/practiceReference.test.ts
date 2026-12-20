import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { practiceMap, practiceReference } from "#core/practice/practiceMap.ts";
import { derivePracticeReference } from "#core/practice/practiceReference.ts";
import { distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { MapData } from "#core/data/roads.ts";
import { signLabel } from "#core/data/signs.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import type { Traffic } from "#core/data/traffic.ts";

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
      if (code === "merge-right") {
        assert.equal(marker.value, "practice:simulated");
        continue;
      }
      if (code === "265-3.8") {
        assert.equal(
          marker.value,
          "practice:" + ref.signs["265"]!.id + "-simulated",
        );
        continue;
      }
      assert.ok(marker.value.includes(ref.signs[code]!.id));
      codes.add(code);
    }
  }
  for (const code of ["205", "206", "215", "222", "274-30", "306", "350"])
    assert.ok(codes.has(code));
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
test("catalogue counts cover every coded snapshot marker including supplementary plates", () => {
  const codes = new Set(
    traffic.signs.flatMap((s) => s.stack ?? (s.code ? [s.code] : [])),
  );
  assert.deepEqual(new Set(Object.keys(ref.signs)), codes);
  assert.equal(ref.signRecords, traffic.signs.length);
  assert.equal(
    Object.values(ref.signs).reduce((n, s) => n + s.mainCount, 0),
    traffic.signs.filter((s) => s.code).length,
  );
  for (const [code, s] of Object.entries(ref.signs)) {
    assert.equal(
      s.count,
      traffic.signs.filter((m) => m.code === code || m.stack?.includes(code))
        .length,
    );
    assert.equal(
      s.mainCount,
      traffic.signs.filter((m) => m.code === code).length,
    );
    assert.notEqual(signLabel(code), "未识别标志");
    // The local height-limit detections have no measured height.
    assert.equal(supportedFace(code), code !== "265", code);
  }
  assert.deepEqual(
    derivePracticeReference(city, {
      ...traffic,
      signs: traffic.signs.toReversed(),
    }).signs,
    ref.signs,
  );
});
test("source records are retained independently of the simulated sign geometry", () => {
  for (const [code, s] of Object.entries(ref.signs)) {
    const marker = traffic.signs.find((m) => m.id === s.id)!;
    assert.ok(marker.code === code || marker.stack?.includes(code));
    assert.equal(s.way, marker.candidateWay);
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
