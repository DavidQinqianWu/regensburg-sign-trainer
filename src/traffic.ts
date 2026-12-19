import { clamp, local, mapPoint, width, type Network } from "./roads.ts";
export interface Marker {
  id: string;
  lat: number;
  lng: number;
  code: string | null;
  value: string;
  observed: string | null;
  heading: number | null;
  direction: "feature" | "camera" | "estimate" | "unknown" | "manual";
  correctionId?: string;
  candidateWay: number | null;
  offset: number | null;
}
export interface Traffic {
  signs: Marker[];
  observations: {
    id: string;
    lat: number;
    lng: number;
    category: string;
    value: string;
    source: string;
  }[];
  lamps: { id: string; lat: number; lng: number; source: string }[];
}
export function place(
  net: Network,
  q: Pick<Marker, "lat" | "lng">,
  heading: number | null,
) {
  const pt = mapPoint(q);
  let min = Infinity,
    match = null;
  for (const s of net.nearby(pt)) {
    const { ahead, right } = local(pt, s.a, s.yaw);
    const d = Math.hypot(right, ahead - clamp(ahead, 0, s.length));
    if (d > (width * s.road.lanes) / 2 + 12 || d >= min) continue;
    const oneWay = s.road.forward === s.road.lanes;
    const along = Math.cos(s.yaw - ((heading ?? 0) * Math.PI) / 180);
    if (heading !== null && (oneWay ? along : Math.abs(along)) < 0.65) continue;
    const yaw = s.yaw + (!oneWay && right < 0 ? Math.PI : 0);
    min = d;
    match = {
      candidateWay: s.road.id,
      offset: Math.round(d * 10) / 10,
      heading: heading ?? ((yaw * 180) / Math.PI + 360) % 360,
    };
  }
  return match ?? { candidateWay: null, offset: null, heading };
}
