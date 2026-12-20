import { mkdir, readFile, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  validateCity,
  isExamEligible,
} from "#core/algorithms/assessment/validation.ts";
import { snapshotFiles } from "#storage/snapshots.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";

const city: MapData = JSON.parse(await readFile("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  await readFile("public/traffic.json", "utf8"),
);
const manifest = await readFile("public/snapshot.json");
const { version, files } = snapshotFiles(city, traffic);
assert.ok(
  files["snapshot.json"].equals(manifest),
  "Map and traffic versions differ",
);
const report = validateCity(city, traffic, version);
console.table(
  report.pilots.map((p) => ({
    route: p.title,
    replay: p.passed,
    exam: isExamEligible(report, p.wayIds),
    unresolved: p.unresolved.length,
    map: p.map,
    drive: p.drive,
  })),
);
assert.ok(
  report.pilots.every((p) => p.passed),
  "Pilot route changed. Review before publishing a city report.",
);
await mkdir("reports", { recursive: true });
await writeFile(
  "reports/city-validation.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log({
  version,
  issues: report.counts,
  quarantinedWays: report.quarantinedWays.length,
  report: "reports/city-validation.json",
});
