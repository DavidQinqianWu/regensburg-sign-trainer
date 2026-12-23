import { readFile, writeFile } from "node:fs/promises";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { buildRegensburg } from "#core/regensburg/build.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { settleSigns } from "#core/regensburg/posts.ts";
import { joinSouth } from "#core/regensburg/south.ts";
import { isPublicRoad } from "#core/regensburg/roads.ts";
import { southSignMarkers } from "#core/regensburg/southSigns.ts";
import { dropBlockingRefuges } from "#core/regensburg/refugeCheck.ts";
import { openTerrain } from "../import/readTerrain.ts";

const read = async (name: string) => JSON.parse(await readFile("public/" + name, "utf8"));
const [city, traffic, roadside, manifest, south, terrain, southSigns] = await Promise.all([
  read("city.json"),
  read("traffic.json"),
  read("roadside.json"),
  read("snapshot.json"),
  read("south.json"),
  read("terrain.json"),
  read("south-signs.json"),
]);
const whole = joinSouth(city, traffic, roadside, south);
// Photo signs go first: a mapped or inferred sign at the same spot then yields to them.
whole.traffic.signs.unshift(...southSignMarkers(roadNetwork({ ...whole.city, roads: whole.city.roads.filter(isPublicRoad) }), southSigns));
// What the street photos along bus 16 show and OpenStreetMap does not have yet.
const seen = JSON.parse(await readFile("data/bus16/0-ground.json", "utf8")) as { unmarked?: number[]; signals?: { node: number }[] };
for (const { node } of seen.signals ?? [])
  for (const road of whole.city.roads) {
    const ends = [road.nodeIds?.[0], road.nodeIds?.at(-1)];
    const last = ends[1] === node;
    if (!isPublicRoad(road) || !ends.includes(node) || road.controls?.some((c) => c.node === node)) continue;
    const oneWay = road.profile?.directionSource === "oneway";
    if (oneWay && !last) continue;
    (road.controls ??= []).push({ index: last ? road.points.length - 1 : 0, node, stop: false, yield: false, reverse: !last });
  }
const { file, report } = buildRegensburg(whole.city, whole.traffic, whole.roadside, manifest.version.slice(0, 12) + ".4", openTerrain(terrain));
// Two lanes in the source data, but the street photos show no line between them.
for (const road of file.roads) if (seen.unmarked?.includes(road.id)) road.marked = false;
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
