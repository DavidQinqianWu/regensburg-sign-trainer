import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { RoadsideSource } from "#core/regensburg/roadside.ts";
import type { Element } from "./osmElements.ts";

type Tags = Record<string, string>;
const pick = (tags: Tags, wanted: RegExp) =>
  Object.fromEntries(Object.entries(tags).filter(([key]) => wanted.test(key)));

export function readRoadside(elements: Element[], timestamp: string) {
  const source: RoadsideSource = { timestamp, paths: [], ways: {}, crossings: {} };
  for (const { type, id, tags = {}, geometry } of [...elements].sort((a, b) => a.id - b.id)) {
    if (type === "node") {
      const kept = pick(tags, /^crossing:island$/);
      if (tags.highway === "crossing" && kept["crossing:island"] === "yes") source.crossings[id] = kept;
    } else if (/^(footway|cycleway|path)$/.test(tags.highway ?? "") && geometry) {
      source.paths.push({
        id,
        tags: pick(tags, /^(highway|bicycle|foot|segregated|surface|((cycleway|footway):)?width|bridge|tunnel|covered|indoor|level|access|area|informal|crossing:markings)$/),
        points: geometry.map((g) => mapPoint({ lat: g.lat, lng: g.lon }).map((n) => Number(n.toFixed(2))) as [number, number]),
      });
    } else {
      const kept = pick(tags, /^((access|vehicle|motor_vehicle|bus|psv|bicycle):lanes(:forward|:backward)?|sidewalk(:left|:right|:both)?|cycleway(:left|:right|:both)?(:lane)?)$/);
      if (Object.keys(kept).length) source.ways[id] = { ...kept, ...(tags.oneway && { oneway: tags.oneway }) };
    }
  }
  return source;
}
