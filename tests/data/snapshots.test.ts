import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { MapData, Road } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";
import roads from "../fixtures/driving-roads.json" with { type: "json" };
import { publishStatic, snapshotFiles } from "#storage/snapshots.ts";

const city: MapData = {
  roads: roads as Road[],
  heights: [
    [330, 330],
    [330, 330],
  ],
};
const traffic: Traffic = {
  lamps: [],
  observations: [],
  signs: [
    {
      id: "fixture",
      code: "206",
      value: "regulatory--stop",
      candidateWay: 5098134,
      lat: 49.024,
      lng: 12.117,
      direction: "unknown",
      observed: null,
      heading: null,
      offset: null,
    },
  ],
};

async function directory(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "trainer-snapshots-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("snapshot identity covers both exact files and is deterministic", () => {
  const { files, version } = snapshotFiles(city, traffic);
  const cityHash = createHash("sha256")
    .update(files["city.json"])
    .digest("hex");
  const trafficHash = createHash("sha256")
    .update(files["traffic.json"])
    .digest("hex");
  assert.deepEqual(JSON.parse(files["snapshot.json"].toString()), {
    version: createHash("sha256")
      .update(cityHash + ":" + trafficHash)
      .digest("hex"),
    city: cityHash,
    traffic: trafficHash,
  });
  assert.deepEqual(snapshotFiles(city, traffic).files, files);
  assert.notEqual(
    snapshotFiles({ ...city, origin: [0, 0] }, traffic).version,
    version,
  );
  const changed = structuredClone(traffic);
  changed.signs[0]!.code = "205";
  assert.notEqual(snapshotFiles(city, changed).version, version);
  changed.signs[0]!.candidateWay = -1;
  assert.throws(() => snapshotFiles(city, changed), /Invalid sign or road/);
});

test("a failed database commit restores both files and the old manifest", async (t) => {
  const root = await directory(t);
  const { files } = snapshotFiles(city, traffic);
  await publishStatic(root, (install) => install(files));
  const next = snapshotFiles(
    { ...city, origin: [0, 0] },
    { ...traffic, signs: [{ ...traffic.signs[0]!, code: "205" }] },
  );
  await assert.rejects(
    publishStatic(root, async (install) => {
      await install(next.files);
      throw Error("failed commit");
    }),
    /failed commit/,
  );
  assert.deepEqual((await readdir(root)).sort(), Object.keys(files).sort());
  for (const [file, bytes] of Object.entries(files))
    assert.deepEqual(await readFile(join(root, file)), bytes);
});

test("an interrupted file replacement rolls back a partially installed pair", async (t) => {
  const root = await directory(t);
  await writeFile(join(root, "city.json"), "original city");
  await mkdir(join(root, "traffic.json"));
  await assert.rejects(
    publishStatic(root, (install) =>
      install(snapshotFiles(city, traffic).files),
    ),
  );
  assert.equal(
    await readFile(join(root, "city.json"), "utf8"),
    "original city",
  );
  assert.deepEqual((await readdir(root)).sort(), ["city.json", "traffic.json"]);
});

test("the browser retries the complete pair and rejects persistently mixed versions", async () => {
  const { loadSnapshot } = await import("#core/data/snapshot.ts");
  const { files, version } = snapshotFiles(city, traffic);
  let manifests = 0;
  let mixed = true;
  const request: typeof fetch = async (input) => {
    const name = String(input);
    if (name === "snapshot.json") {
      manifests++;
      return new Response(files["snapshot.json"].toString());
    }
    assert.ok(name.endsWith("?v=" + version));
    if (name.startsWith("traffic"))
      return new Response(
        mixed || manifests === 1 ? "{}" : files["traffic.json"].toString(),
      );
    return new Response(files["city.json"].toString());
  };
  await assert.rejects(loadSnapshot(request), /mismatch/);
  assert.equal(manifests, 2);
  manifests = 0;
  mixed = false;
  assert.deepEqual(await loadSnapshot(request), { city, traffic, version });
  assert.equal(manifests, 2);
});
