import { bearing, distance } from "../algorithms/roads/geometry.ts";
import { carLanes } from "../algorithms/roads/lanes.ts";
import { corridor, position } from "../algorithms/traffic/trafficRoute.ts";
import type { Point } from "../data/roads.ts";
import type { RegensburgFile } from "./build.ts";
import { openRegensburg, type Regensburg } from "./city.ts";

// Places where a car that keeps to its lane would touch an island.
export function refugeConflicts({ model, mesher }: Pick<Regensburg, "model" | "mesher">) {
  const found = new Map<string, Point>();
  let checked = 0;
  for (const edge of model.graph.edges) {
    const { road, i, reverse } = edge;
    if (!road.refuges) continue;
    const length = distance(road.points[i]!, road.points[i + 1]!);
    for (const lane of carLanes(road, reverse)) {
      const path = corridor(model, edge, 0, lane.index);
      if (!path.length) continue;
      checked++;
      for (let at = 0; at < length; at += 0.5) {
        const p = position(path, at);
        if (!mesher.blocked(p, bearing(p, position(path, at + 0.4)))) continue;
        const { p: at0 } = [...road.refuges].sort((a, b) => distance(a.p, p) - distance(b.p, p))[0]!;
        found.set(at0.join(), at0);
      }
    }
  }
  return { checked, conflicts: [...found.values()] };
}

// Lane widths and corner radii are mostly estimates. Where they leave no room
// for a mapped island, the island gives way so that the road stays passable.
export function dropBlockingRefuges(file: RegensburgFile) {
  let dropped = 0;
  for (let pass = 0; pass < 4; pass++) {
    const { conflicts } = refugeConflicts(openRegensburg(structuredClone(file)));
    if (!conflicts.length) return dropped;
    dropped += conflicts.length;
    for (const p of conflicts) {
      const nodes = new Set<number>();
      for (const road of file.roads) {
        if (!road.refuges) continue;
        for (const c of road.crossings ?? []) if (distance(road.points[c.index]!, p) < 0.02) nodes.add(c.node);
        road.refuges = road.refuges.filter((r) => distance(r.p, p) > 0.02);
        if (!road.refuges.length) delete road.refuges;
      }
      file.signs = file.signs.filter((s) => ![...nodes].some((n) => s.id.startsWith(`ai-refuge-${n}-`)));
    }
  }
  throw Error("Refuge islands still block the road");
}
