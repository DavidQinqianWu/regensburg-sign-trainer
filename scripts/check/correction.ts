import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect } from "#storage/db.ts";
import { exportTraffic } from "../export/placements.ts";
import { signDetails } from "#core/algorithms/signs/evidence.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";
import { supportedFace } from "#core/data/signFaces.ts";

// Shadow the table for just this transaction. Never publish a test correction,
// touch a real identity sequence or change another user's active edits.
const db = connect();
try {
  const city: MapData = JSON.parse(await readFile("public/city.json", "utf8"));
  const traffic: Traffic = JSON.parse(
    await readFile("public/traffic.json", "utf8"),
  );
  const sample = traffic.signs.find(
    (s) =>
      !s.correctionId &&
      !s.id.startsWith("osm-") &&
      s.candidateWay &&
      s.heading !== null &&
      s.code &&
      supportedFace(s.code),
  );
  assert.ok(sample);
  await db.begin("isolation level repeatable read", async (tx) => {
    const raw = () => tx`select * from mapillary_signs where id=${sample.id}`;
    const before = await raw();
    assert.equal(before.length, 1);
    await tx`create temporary table sign_corrections on commit drop as select * from public.sign_corrections`;
    const heading = (sample.heading! + 1) % 360;
    const code = sample.code === "274-30" ? "274-40" : "274-30";
    await tx`insert into sign_corrections (id,sign_id,code,heading,evidence,created_at)
      values(-1,${sample.id},${code},${heading},'isolated export check',now())`;
    const edited = await exportTraffic(tx, city);
    const marker = edited.signs.find((s) => s.id === sample.id)!;
    assert.equal(marker.correctionId, "-1");
    assert.equal(marker.heading, heading);
    assert.equal(marker.code, code);
    assert.equal(marker.direction, "manual");
    assert.match(signDetails(marker), /人工修正/);
    assert.ok(supportedFace(marker.code));
    await tx`update sign_corrections set revoked_at=now() where id=-1`;
    const restored = await exportTraffic(tx, city);
    assert.ok(
      JSON.stringify(restored) === JSON.stringify(traffic),
      "Reverted export differs from published data",
    );
    assert.deepEqual([...(await raw())], [...before]);
    console.log(
      "Correction and revocation verified against unchanged source",
      sample.id,
    );
  });
} finally {
  await db.end();
}
