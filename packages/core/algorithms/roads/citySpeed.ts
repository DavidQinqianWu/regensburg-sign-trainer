import { roadLimit, signedLimit } from "./roadRules.ts";
import { bearing, distance, local, mapPoint } from "./geometry.ts";
import type { MapData, Point, Road } from "../../data/roads.ts";
import type { DirectedEdge } from "./routing.ts";
import type { Marker, Traffic } from "../../data/traffic.ts";

// An explicit default for the simulated city only.
const urban = 50;
// Sign locations come through lat/lng, then project back into metres.
const tolerance = 1e-6;

function posted(code: string) {
  if (code === "274.2" || code === "325.2") return urban;
  if (code === "325.1") return null; // Walking pace has no numeric score.
  return signedLimit([{ code, at: 0, verified: true }], 0).limit;
}

function profile(road: Road, reverse: boolean, signs: Marker[]) {
  if (reverse && road.profile?.directionSource === "oneway") return;
  const direction = reverse ? -1 : 1;
  const changes = [];
  for (const sign of signs) {
    if (!sign.match || sign.match.reverse === null) return;
    if (sign.match.reverse !== reverse) continue;
    const i = sign.match.segment;
    if (i === null) return;
    const a = road.points[i + Number(reverse)];
    const b = road.points[i + Number(!reverse)];
    if (!a || !b || sign.direction !== "manual" || sign.heading === null)
      return;
    const yaw = bearing(a, b);
    const at = local(mapPoint(sign), a, yaw).ahead;
    if (!(at >= -tolerance && at <= distance(a, b) + tolerance)) return;
    const code = sign.code!;
    changes.push({ i, at, a, yaw, code, limit: posted(code) });
  }
  const ordered = changes.sort(
    (a, b) => direction * (a.i - b.i) || a.at - b.at,
  );

  // An outgoing zone gate as the first sign means this direction starts
  // inside the zone. A plain 274 sign starts at its pole, even on a way
  // whose summary maxspeed already describes the restricted stretch.
  const first = ordered[0]?.code;
  const key = reverse ? "maxspeed:backward" : "maxspeed:forward";
  const inherited =
    road.rules?.[key] !== undefined ||
    first === "274.2" ||
    first === "325.2" ||
    (!first && road.rules?.maxspeed !== undefined);
  const initial = inherited ? roadLimit(road, reverse).limit : urban;

  return (i: number, p: Point) => {
    let limit = initial;
    for (const change of ordered) {
      if (direction * (change.i - i) > 0) break;
      if (
        i === change.i &&
        local(p, change.a, change.yaw).ahead + tolerance < change.at
      )
        break;
      limit = change.limit;
    }
    return limit;
  };
}

// A position lookup works after a restart midway along a road and does
// not carry a previous street's limit into an unrelated turn.
export function citySpeedLimits(city: MapData, traffic: Traffic) {
  const profiles = new Map(
    city.roads.map((road) => {
      const signs = traffic.signs.filter(
        (s) => s.candidateWay === road.id && /^(274|325)/.test(s.code ?? ""),
      );
      return [
        road,
        {
          forward: profile(road, false, signs),
          backward: profile(road, true, signs),
        },
      ];
    }),
  );
  return ({ road, i, reverse }: DirectedEdge, p: Point): number | null => {
    const entry = profiles.get(road);
    if (
      !entry ||
      !road.points[i] ||
      !road.points[i + 1] ||
      !Number.isFinite(p[0]) ||
      !Number.isFinite(p[1])
    )
      return null;
    const lookup = reverse ? entry.backward : entry.forward;
    return lookup?.(i, p) ?? null;
  };
}
