import {
  clamp,
  delta,
  distance,
  local,
  mapPoint,
  move,
  type Control,
  type Network,
} from "./roads.ts";
import { lanesFor, roadWidth } from "./lanes.ts";
import type { Marker } from "./traffic.ts";

type Comparison = {
  node: number;
  way: number;
  distance: number;
  angle: number | null;
  reason:
    | "category"
    | "road"
    | "heading"
    | "uncertain"
    | "undated"
    | "historical"
    | "consistent";
};
export interface SignMatch {
  mappedDirection?: boolean;
  segment: number | null;
  reverse: boolean | null;
  lanes: number[] | null;
  alternatives: number[];
  controls: Comparison[];
  supplementOf?: string;
}

// Keep every input observation. These are candidate road associations, not
// evidence of a legal lane restriction. Segment indices follow the export.
export function placeSign(
  net: Network,
  sign: Pick<Marker, "id" | "lat" | "lng" | "heading">,
  source?: {
    direction?: string;
    reversedWays?: Record<number, Record<string, string>>;
    laneSigns?: string;
    value: string;
  },
) {
  const pt = mapPoint(sign);
  const node = sign.id.startsWith("osm-")
    ? Number(sign.id.slice(4))
    : undefined;
  const candidates = [];
  for (const { road, i, a, yaw, length } of net.nearby(pt)) {
    const { ahead, right } = local(pt, a, yaw);
    const d = Math.hypot(right, ahead - clamp(ahead, 0, length));
    if (d > roadWidth(road) / 2 + 12) continue;
    const onWay =
      node !== undefined &&
      (node === road.nodeIds?.[i] || node === road.nodeIds?.[i + 1]);
    const oneWay = road.profile
      ? road.profile.directionSource === "oneway"
      : road.forward === road.lanes && road.kind !== "service";
    const cosine =
      sign.heading === null
        ? null
        : Math.cos(yaw - (sign.heading * Math.PI) / 180);
    if (cosine !== null && (oneWay ? cosine : Math.abs(cosine)) < 0.65)
      continue;
    const mapped =
      onWay &&
      cosine === null &&
      (source?.direction === "forward" || source?.direction === "backward");
    const reverse = mapped
      ? (source?.direction === "backward") !==
        (source?.reversedWays?.[road.id]?.oneway === "-1")
      : !oneWay && (cosine === null ? right < 0 : cosine < 0);
    if (mapped && oneWay && reverse) continue;
    const score = d + (cosine === null ? 0 : 6 * (1 - Math.abs(cosine)));
    candidates.push({
      road,
      i,
      d,
      score,
      onWay,
      reverse,
      mapped,
      yaw: yaw + (reverse ? Math.PI : 0),
    });
  }
  candidates.sort(
    (a, b) => Number(b.onWay) - Number(a.onWay) || a.score - b.score,
  );
  const best = candidates[0];
  const alternatives = new Set<number>();
  for (const c of candidates) {
    if (
      best &&
      c.road !== best.road &&
      c.onWay === best.onWay &&
      c.score <= best.score + 2
    )
      alternatives.add(c.road.id);
  }
  const match: SignMatch = {
    ...(best?.mapped ? { mappedDirection: true } : {}),
    segment: best?.i ?? null,
    reverse: best?.reverse ?? null,
    lanes: null,
    alternatives: [...alternatives],
    controls: [],
  };
  const laneSigns = source?.laneSigns?.split("|");
  if (
    best?.onWay &&
    best.mapped &&
    !alternatives.size &&
    laneSigns &&
    laneSigns.length === lanesFor(best.road, best.reverse).length
  ) {
    const lanes = laneSigns.flatMap((v, i) => (v === source?.value ? [i] : []));
    if (lanes.length) match.lanes = lanes;
  }
  return {
    candidateWay: best?.road.id ?? null,
    heading:
      sign.heading ?? (best ? ((best.yaw * 180) / Math.PI + 360) % 360 : null),
    offset: best ? Math.round(best.d * 10) / 10 : null,
    match,
  };
}

// The seven-metre search radius only finds records to compare. Camera and
// inferred headings never suppress a mapped STOP or yield sign.
function compare(
  sign: Marker,
  c: Control,
  cutoff: number,
): Comparison | undefined {
  if (c.node === undefined) return;
  const d = distance(mapPoint(sign), move(c.point, c.yaw, 0, c.edge + 0.35));
  if (d >= 7) return;
  const angle =
    sign.heading === null
      ? null
      : (Math.abs(delta((sign.heading * Math.PI) / 180, c.yaw)) * 180) /
        Math.PI;
  function reason(): Comparison["reason"] {
    if (sign.code !== (c.stop ? "206" : "205")) return "category";
    if (sign.candidateWay !== c.road.id) return "road";
    if (angle === null || angle > 25) return "heading";
    if (
      sign.match?.alternatives.length ||
      (sign.direction !== "feature" && sign.direction !== "manual")
    )
      return "uncertain";
    if (!sign.observed || !Number.isFinite(Date.parse(sign.observed)))
      return "undated";
    if (Date.parse(sign.observed) < cutoff) return "historical";
    return "consistent";
  }
  return {
    node: c.node,
    way: c.road.id,
    distance: Math.round(d * 10) / 10,
    angle: angle === null ? null : Math.round(angle),
    reason: reason(),
  };
}

export function linkSigns(signs: Marker[], controls: Control[]) {
  // Use the dataset's newest observation as a reproducible reference. The
  // three-year window is a display safeguard, not a claim of field accuracy.
  const newest = signs.reduce(
    (t, s) => Math.max(t, Date.parse(s.observed ?? "") || 0),
    0,
  );
  const cutoff = newest - 3 * 365 * 86400000;
  const priority = controls.filter((c) => c.stop || c.giveWay);
  const mains = signs.filter(
    (s) => s.code && !s.value.startsWith("complementary--") && s.observed,
  );
  for (const s of signs) {
    if (!s.match) continue;
    if (s.code === "205" || s.code === "206") {
      for (const control of priority) {
        const comparison = compare(s, control, cutoff);
        if (comparison) s.match.controls.push(comparison);
      }
    }
    if (
      !s.value.startsWith("complementary--") ||
      !s.observed ||
      s.heading === null ||
      !s.candidateWay
    )
      continue;
    const time = Date.parse(s.observed),
      point = mapPoint(s);
    const nearby = mains.filter(
      (m) =>
        m.candidateWay === s.candidateWay &&
        m.heading !== null &&
        Math.cos(((m.heading - s.heading!) * Math.PI) / 180) > 0.9 &&
        Math.abs(Date.parse(m.observed!) - time) <= 5000 &&
        distance(point, mapPoint(m)) < 1.5,
    );
    if (nearby.length === 1) s.match.supplementOf = nearby[0]!.id;
  }
}

export function representsControl(
  sign: Marker,
  node: number | undefined,
  way: number,
) {
  return (
    sign.match?.controls.some(
      (c) => c.node === node && c.way === way && c.reason === "consistent",
    ) ?? false
  );
}
