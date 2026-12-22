import type { LatLng } from "./geo.ts";

// UTM on the GRS80 ellipsoid, as used by the German survey offices
// (EPSG:25832 is zone 32). Krueger's series to the fourth order is exact to
// less than a millimetre inside a zone.
const radius = 6378137,
  flattening = 1 / 298.257222101,
  scale = 0.9996,
  falseEast = 500000;
const n = flattening / (2 - flattening);
const mean = (radius / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const eccentricity = Math.sqrt(flattening * (2 - flattening));
const toPlane = [
  n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3 + (41 / 180) * n ** 4,
  (13 / 48) * n ** 2 - (3 / 5) * n ** 3 + (557 / 1440) * n ** 4,
  (61 / 240) * n ** 3 - (103 / 140) * n ** 4,
  (49561 / 161280) * n ** 4,
];
const toSphere = [
  n / 2 - (2 / 3) * n ** 2 + (37 / 96) * n ** 3 - (1 / 360) * n ** 4,
  (1 / 48) * n ** 2 + (1 / 15) * n ** 3 - (437 / 1440) * n ** 4,
  (17 / 480) * n ** 3 - (37 / 840) * n ** 4,
  (4397 / 161280) * n ** 4,
];
const degrees = 180 / Math.PI;
const centre = (zone: number) => zone * 6 - 183;

export function fromUtm(east: number, north: number, zone = 32): LatLng {
  const xi = north / (scale * mean),
    eta = (east - falseEast) / (scale * mean);
  let [x, e] = [xi, eta];
  toSphere.forEach((b, i) => {
    const k = 2 * (i + 1);
    x -= b * Math.sin(k * xi) * Math.cosh(k * eta);
    e -= b * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  const conformal = Math.sin(x) / Math.cosh(e);
  // From the conformal to the geographic latitude, which converges quickly.
  const target = Math.atanh(conformal);
  let sine = conformal;
  for (let i = 0; i < 6; i++) sine = Math.tanh(target + eccentricity * Math.atanh(eccentricity * sine));
  return { lat: Math.asin(sine) * degrees, lng: centre(zone) + Math.atan2(Math.sinh(e), Math.cos(x)) * degrees };
}

export function toUtm({ lat, lng }: LatLng, zone = 32): [east: number, north: number] {
  const sine = Math.sin(lat / degrees),
    away = (lng - centre(zone)) / degrees;
  const t = Math.sinh(Math.atanh(sine) - eccentricity * Math.atanh(eccentricity * sine));
  const xi = Math.atan2(t, Math.cos(away)),
    eta = Math.asinh(Math.sin(away) / Math.hypot(t, Math.cos(away)));
  let [x, e] = [xi, eta];
  toPlane.forEach((a, i) => {
    const k = 2 * (i + 1);
    x += a * Math.sin(k * xi) * Math.cosh(k * eta);
    e += a * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  return [falseEast + scale * mean * e, scale * mean * x];
}
