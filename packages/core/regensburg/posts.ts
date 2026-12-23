import { bearing, clamp, distance, mapPoint, move } from "../algorithms/roads/geometry.ts";
import { roadWidth } from "../algorithms/roads/lanes.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Regensburg } from "./city.ts";
import { drawnRoad } from "./drawnRoad.ts";
import { createSites } from "./nameSigns.ts";
import { collectArms } from "./roads.ts";
import { degree } from "./controls.ts";
import { locate, type PlacedSign } from "./signPlan.ts";
import type { SurroundingsSource } from "./surroundings.ts";

const keepRight = "222";
const priority = new Set(["205", "206", "215"]);

// Signs are first planned beside their own road. Near a junction that spot
// can lie on the carriageway of the other street. Move such a sign to the
// nearest free spot of the same approach, or leave it out: nothing may stand
// where cars drive.
export function settleSigns(map: Regensburg, source: SurroundingsSource) {
  const { net, mesher, city } = map;
  const roads = new Map(city.roads.map((r) => [r.id, r]));
  const arms = collectArms(city.roads);
  const sites = createSites(map, source);
  const drawn = drawnRoad(mesher);
  const report = { kept: 0, moved: 0, removed: 0, islands: 0, furthest: 0 };

  // The line of a road between the junctions around one of its segments.
  function stretch(road: Road, segment: number) {
    const ends = (i: number) => i === 0 || i === road.points.length - 1 || degree(arms.get(road.nodeIds![i]!) ?? []) > 2;
    let [from, to] = [segment, segment + 1];
    while (!ends(from)) from--;
    while (!ends(to)) to++;
    return { from, to };
  }
  function at(road: Road, { from, to }: { from: number; to: number }, metres: number) {
    let left = metres;
    for (let i = from; i < to; i++) {
      const [a, b] = [road.points[i]!, road.points[i + 1]!];
      const d = distance(a, b);
      if (left <= d || i === to - 1) return { segment: i, a, yaw: bearing(a, b), ahead: clamp(left, 0, d) };
      left -= d;
    }
  }
  const lngLat = ([x, z]: Point) => ({ lat: 49.028 - z / 111195, lng: 12.13 + x / 72945 });

  const signs: PlacedSign[] = [];
  for (const sign of map.traffic.signs as PlacedSign[]) {
    const road = roads.get(sign.candidateWay!)!;
    const p = mapPoint(sign);
    const codes = sign.stack ?? [sign.code!];
    const facing = ((sign.heading ?? 0) * Math.PI) / 180;
    // The post and both edges of the plate.
    const clear = (q: Point) => !net.paved!(q, road) && !drawn(q, net.height(q, road));
    const open = (q: Point) => clear(q) && ![-0.4, 0.4].some((d) => net.paved!(move(q, facing, 0, d), road));
    if (codes[0] === keepRight) {
      // Without a mapped island this sign would stand between the lanes.
      if (mesher.onRefuge(p) || open(p)) signs.push(sign);
      else report.islands++;
      continue;
    }
    const good = (q: Point, wall: number) => open(q) && sites.free(q, net.height(q, road), 0.3, wall);
    if (good(p, 0)) {
      signs.push(sign);
      report.kept++;
      continue;
    }
    const spot = locate(road, p);
    const reverse = sign.match!.reverse!;
    const part = stretch(road, spot.segment);
    let before = spot.ahead,
      total = 0;
    for (let i = part.from; i < part.to; i++) {
      const d = distance(road.points[i]!, road.points[i + 1]!);
      if (i < spot.segment) before += d;
      total += d;
    }
    const side = Math.sign(spot.right) || (reverse ? -1 : 1);
    const edge = roadWidth(road) / 2 + (road.setting === "urban" ? 0.55 : 1.3) + (road.kind === "motorway" ? 2.6 : 0);
    // A give-way sign belongs to its line, others may stand further away.
    const reach = codes.some((c) => priority.has(c)) ? 16 : 40;
    const tries: { along: number; out: number; cost: number }[] = [];
    for (let along = -reach; along <= reach; along += 1)
      for (const out of [0, 0.4, 0.8, 1.3, 2, 2.8])
        if (before + along > 0 && before + along < total) tries.push({ along, out, cost: Math.abs(along) + out * 2.5 });
    tries.sort((a, b) => a.cost - b.cost);
    const place = (test: (q: Point) => boolean) => {
      for (const t of tries) {
        const c = at(road, part, before + t.along)!;
        const q = move(c.a, c.yaw, c.ahead, side * (edge + t.out));
        if (test(q)) return { q, c };
      }
    };
    // In a narrow lane it is enough that the post itself is off the road.
    const found = place((q) => good(q, 0.25)) ?? place((q) => good(q, 0)) ?? place((q) => clear(q) && !sites.inHouse(q, 0));
    if (!found) {
      report.removed++;
      continue;
    }
    const { q, c } = found;
    report.moved++;
    report.furthest = Math.max(report.furthest, distance(p, q));
    const { lat, lng } = lngLat(q);
    const heading = (((c.yaw + (reverse ? Math.PI : 0)) * 180) / Math.PI + 720) % 360;
    signs.push({
      ...sign,
      lat: Number(lat.toFixed(7)),
      lng: Number(lng.toFixed(7)),
      heading: Number(heading.toFixed(1)),
      match: { ...sign.match!, segment: c.segment },
    });
  }
  return { signs, report };
}
