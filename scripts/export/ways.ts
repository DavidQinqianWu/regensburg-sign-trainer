import { parseLanes, isZebra, pathType, metres } from "#core/algorithms/roads/lanes.ts";
import { mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point, Road, MapData } from "#core/data/roads.ts";

export type NodeTags = Record<string, string>;
export type SourceWay = {
  id: number | string;
  tags: NodeTags;
  nodes: number[];
  points: { lat: number; lon: number }[];
};

// OSM ways and their control nodes as roads of the trainer.
export function readWays(ways: Iterable<SourceWay>, controls: ReadonlyMap<number, NodeTags>) {
  const roads: Road[] = [];
  const paths: NonNullable<MapData["paths"]> = [];
  for (const w of ways) {
    const t = w.tags;
    const nodes: number[] = w.nodes;
    const points: Point[] = w.points.map((g) => {
      const [x, z] = mapPoint({ lat: g.lat, lng: g.lon });
      return [Math.round(x * 100) / 100, Math.round(z * 100) / 100];
    });
    if (points.length < 2 || points.some((p) => !p.every(Number.isFinite)))
      throw Error("Invalid OSM way " + w.id);
    if (["path", "footway", "cycleway"].includes(t.highway!)) {
      const kind = pathType(t);
      if (kind)
        paths.push({
          id: Number(w.id),
          kind,
          points,
          width: metres(t.width) ?? (kind === "shared" ? 2.5 : 1.8),
        });
      continue;
    }
    const reverse = t.oneway === "-1";
    if (reverse) {
      nodes.reverse();
      points.reverse();
    }
    const roundabout = t.junction === "roundabout";
    const road: Road = {
      id: Number(w.id),
      kind: t.highway,
      name: t.name ?? t.ref ?? "",
      ...parseLanes(t),
      points,
      nodeIds: nodes,
    };
    if (roundabout) road.roundabout = true;
    // Keep source directions as tagged. Consumers can detect normalized -1 ways.
    const rules = Object.fromEntries(
      Object.entries(t as NodeTags).filter(([key]) =>
        /^(oneway|priority_road(:forward|:backward)?|maxspeed(:forward|:backward)?(:conditional)?|maxspeed:type|zone:maxspeed|source:maxspeed|maxspeed:advisory|junction|access|service)$/.test(
          key,
        ),
      ),
    );
    if (Object.keys(rules).length) road.rules = rules;
    if (t.layer) road.layer = Number(t.layer) || 0;
    if (t.tunnel && t.tunnel !== "no") road.tunnel = true;
    if (t.bridge && t.bridge !== "no") road.bridge = true;
    nodes.forEach((node, index) => {
      const tags = controls.get(node);
      if (!tags) return;
      if (tags.highway === "crossing") {
        (road.crossings ??= []).push({ node, index, zebra: isZebra(tags) });
        return;
      }
      const dir = tags["traffic_signals:direction"] ?? tags.direction;
      (road.controls ??= []).push({
        index,
        node,
        stop: tags.highway === "stop",
        yield: tags.highway === "give_way",
        reverse: reverse ? dir === "forward" : dir === "backward",
      });
    });
    roads.push(road);
  }
  return { roads, paths };
}
