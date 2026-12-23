import { linkSigns, placeSign } from "../algorithms/signs/signEvidence.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Marker } from "../data/traffic.ts";

// Signs that Mapillary recognised in street photos along bus 16, south of the
// city database. `heading` is the direction of the traffic that reads the sign.
export type SouthSign = {
  id: string;
  lat: number;
  lng: number;
  value: string;
  code: string;
  heading: number;
  seen: string;
  image: string;
};
export type SouthSigns = { timestamp: string; signs: SouthSign[] };

export function southSignMarkers(net: Network, source: SouthSigns): Marker[] {
  const markers: Marker[] = source.signs.map(({ id, lat, lng, value, code, heading, seen }) => ({
    id,
    lat,
    lng,
    value,
    code,
    observed: seen,
    direction: "feature",
    ...placeSign(net, { id, lat, lng, heading }),
  }));
  linkSigns(markers, net.controls);
  return markers;
}
