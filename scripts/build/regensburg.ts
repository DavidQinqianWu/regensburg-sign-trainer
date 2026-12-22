import { readFile, writeFile } from "node:fs/promises";
import { buildRegensburg } from "#core/regensburg/build.ts";

const read = async (name: string) => JSON.parse(await readFile("public/" + name, "utf8"));
const [city, traffic, manifest] = await Promise.all([read("city.json"), read("traffic.json"), read("snapshot.json")]);
const { file, report } = buildRegensburg(city, traffic, manifest.version.slice(0, 12) + ".1");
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
  signs: count(file.signs.map((s) => s.origin)),
  inferred: count(file.signs.filter((s) => s.origin === "inferred").map((s) => (s.stack ?? [s.code]).join("+"))),
  dropped: report.dropped,
  approaches: count(report.approaches.map((a) => a.rule + "/" + a.source + (a.implicit ? "/implicit" : ""))),
  crossings: report.crossings.length,
  lowestGap: Math.min(...report.crossings.map((c) => c.gap)).toFixed(2),
});
