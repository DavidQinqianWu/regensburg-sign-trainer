import { readFile, writeFile } from "node:fs/promises";
import { buildRegensburg } from "#core/regensburg/build.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { settleSigns } from "#core/regensburg/posts.ts";
import { joinSouth } from "#core/regensburg/south.ts";
import { dropBlockingRefuges } from "#core/regensburg/refugeCheck.ts";
import { openTerrain } from "../import/readTerrain.ts";

const read = async (name: string) => JSON.parse(await readFile("public/" + name, "utf8"));
const [city, traffic, roadside, manifest, south, terrain] = await Promise.all([
  read("city.json"),
  read("traffic.json"),
  read("roadside.json"),
  read("snapshot.json"),
  read("south.json"),
  read("terrain.json"),
]);
const whole = joinSouth(city, traffic, roadside, south);
const { file, report } = buildRegensburg(whole.city, whole.traffic, whole.roadside, manifest.version.slice(0, 12) + ".4", openTerrain(terrain));
const blockingRefuges = dropBlockingRefuges(file);
const settled = settleSigns(openRegensburg(structuredClone(file)), await read("surroundings.json"));
file.signs = settled.signs;
const count = (values: string[]) => {
  const n: Record<string, number> = {};
  for (const v of values) n[v] = (n[v] ?? 0) + 1;
  return n;
};
const text = JSON.stringify(file);
await writeFile("public/regensburg.json", text);
console.log({
  megabytes: (text.length / 1e6).toFixed(1),
  roads: file.roads.length,
  narrowedForMedian: report.narrowed,
  paths: count(file.paths.map((p) => p.kind + (p.split ? "/split" : ""))),
  roadside: { ...report.added, blockingRefuges },
  besideCyclePath: file.roads.filter((r) => r.cyclePath).length,
  signs: count(file.signs.map((s) => s.origin)),
  inferred: count(file.signs.filter((s) => s.origin === "inferred").map((s) => (s.stack ?? [s.code]).join("+"))),
  dropped: report.dropped,
  settled: settled.report,
  approaches: count(report.approaches.map((a) => a.rule + "/" + a.source + (a.implicit ? "/implicit" : ""))),
  crossings: report.crossings.length,
  lowestGap: Math.min(...report.crossings.map((c) => c.gap)).toFixed(2),
});
