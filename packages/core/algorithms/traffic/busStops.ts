import { distance, local } from "../roads/geometry.ts";
import { carLanes, laneWidth } from "../roads/lanes.ts";
import { footprint } from "./trafficFootprint.ts";
import { fitsLargeVehicle, type Leg } from "./trafficRoute.ts";

export type BusStop = {
  name: string;
  way: number;
  segment: number;
  reverse: boolean;
  along: number; // Metres from the start of the segment as stored.
};
type Halt = { stop: BusStop; at: number; pull: number };
// What a bus is doing about its next stop.
export type BusState = {
  served: WeakSet<BusStop>;
  since?: number; // Standing at the stop since then.
  halt?: BusStop;
  leaving?: number; // Position where it left the kerb.
  last?: { name: string; at: number };
  pull: number; // Current distance towards the kerb.
};

const reach = 70;
export const signalLead = 32; // Signals right this far before the stop.
export const pullOutSignal = 3; // Signals left this long before leaving.
export const dwellOf = (id: number) => 11 + (id % 5);

export function busStops(list: BusStop[] = []) {
  const byEdge = new Map<string, BusStop[]>();
  const key = (way: number, segment: number, reverse: boolean) => way + ":" + segment + ":" + +reverse;
  for (const stop of list) {
    const k = key(stop.way, stop.segment, stop.reverse);
    byEdge.set(k, [...(byEdge.get(k) ?? []), stop]);
  }
  // The path position where the nose of a bus stands at the sign.
  function on(leg: Leg): Halt[] {
    const { road, i, reverse } = leg.edge;
    const stops = byEdge.get(key(road.id, i, reverse));
    if (!stops || carLanes(road, reverse).at(-1)?.index !== leg.lane) return [];
    const [a, b] = [road.points[i]!, road.points[i + 1]!];
    const d = distance(a, b);
    return stops.map((stop) => {
      const t = d ? stop.along / d : 0;
      const p: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const pull = Math.max(0, laneWidth(road) / 2 - footprint.bus.width / 2 - 0.2);
      return { stop, at: leg.start + local(p, leg.a, leg.yaw).ahead, pull };
    });
  }
  return {
    next(path: Leg[], front: number, { served, last }: BusState) {
      let best: Halt | undefined;
      // Large stops have several signs in a row. One halt is enough.
      const again = (h: Halt) => served.has(h.stop) || (h.stop.name === last?.name && h.at - last.at < 80);
      for (const leg of path) {
        if (leg.end < front - 1) continue;
        if (leg.start > front + reach) break;
        for (const halt of on(leg)) if (halt.at > front - 1 && halt.at < front + reach && !again(halt) && halt.at < (best?.at ?? Infinity)) best = halt;
      }
      return best;
    },
    // A route on which a bus makes sense: wide enough, and with a stop.
    serves: (path: Leg[]) =>
      byEdge.size > 0 && path.every((l) => fitsLargeVehicle(l.edge, footprint.bus.width)) && path.some((l) => on(l).some((h) => h.at > footprint.bus.length + 12)),
  };
}
