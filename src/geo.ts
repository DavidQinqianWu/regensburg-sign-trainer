const EARTH_RADIUS_M = 6_371_000;

export interface LatLng {
  lat: number;
  lng: number;
}

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** Great-circle distance in meters (haversine formula). */
export function distanceM(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** The point `meters` away from `start` in compass direction `bearingDeg` (0 = north). Flat-earth, fine for < 1 km. */
export function offsetPoint(start: LatLng, bearingDeg: number, meters: number): LatLng {
  const angularDistance = meters / EARTH_RADIUS_M;
  const bearing = toRadians(bearingDeg);
  return {
    lat: start.lat + toDegrees(angularDistance * Math.cos(bearing)),
    lng: start.lng + toDegrees((angularDistance * Math.sin(bearing)) / Math.cos(toRadians(start.lat))),
  };
}
