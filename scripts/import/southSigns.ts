import { readFile, writeFile } from "node:fs/promises";
import { delta, distance, local, mapPoint, bearing, clamp } from "#core/algorithms/roads/geometry.ts";
import { supportedFace } from "#core/data/signFaces.ts";
import { codeForMapillaryValue, displayCode } from "#core/data/signs.ts";
import type { Point, Road } from "#core/data/roads.ts";
import { bus16In, bus16Out } from "#core/regensburg/journeys.ts";
import type { SouthSign, SouthSigns } from "#core/regensburg/southSigns.ts";

// Real signs along bus 16 south of the city database, from the objects that
// Mapillary detected in its street photos (CC BY-SA 4.0):
// `MAPILLARY_TOKEN=... npm run data:south-signs`. Needs no database.
const token = process.env.MAPILLARY_TOKEN;
if (!token) throw Error("Missing MAPILLARY_TOKEN");

const north = 48.98; // Photo signs of the city database begin here.
const reach = 60; // Metres from a road of the bus route.
const lines = new Set([...bus16In.ways, ...bus16Out.ways]);
const south = JSON.parse(await readFile("public/south.json", "utf8")) as { city: { roads: Road[] } };
const segments = south.city.roads.filter((r) => lines.has(r.id)).flatMap((r) => r.points.slice(1).map((b, i) => [r.points[i]!, b] as const));
const onRoute = (p: Point) =>
  segments.some(([a, b]) => {
    const length = distance(a, b);
    const q = local(p, a, bearing(a, b));
    return Math.hypot(q.right, q.ahead - clamp(q.ahead, 0, length)) <= reach;
  });

// The API allows only small boxes.
const cell = 0.008;
const boxes = new Set<string>();
for (const [a, b] of segments)
  for (const [x, z] of [a, b])
    for (const dx of [-reach, reach])
      for (const dz of [-reach, reach]) boxes.add(Math.floor((12.13 + (x + dx) / 72945) / cell) + "," + Math.floor((49.028 - (z + dz) / 111195) / cell));

type Feature = {
  id: string;
  object_value: string;
  object_type: string;
  geometry: { coordinates: [number, number] };
  aligned_direction?: number;
  last_seen_at: string;
  images?: { data: { id: string }[] };
};
const features = new Map<string, Feature>();
for (const key of [...boxes].sort()) {
  const [i, j] = key.split(",").map(Number) as [number, number];
  const bbox = [i * cell, j * cell, (i + 1) * cell, (j + 1) * cell].map((n) => n.toFixed(4)).join(",");
  const response = await fetch(
    `https://graph.mapillary.com/map_features?fields=id,object_value,object_type,geometry,aligned_direction,last_seen_at,images&bbox=${bbox}&limit=2000`,
    { headers: { Authorization: "OAuth " + token } },
  );
  if (!response.ok) throw Error(`${response.status} Mapillary ${(await response.text()).slice(0, 160)}`);
  const { data } = (await response.json()) as { data: Feature[] };
  if (data.length >= 2000) throw Error("Box too large: " + bbox);
  for (const f of data) features.set(f.id, f);
}

const found: SouthSign[] = [];
for (const f of [...features.values()].sort((a, b) => a.id.localeCompare(b.id))) {
  const [lng, lat] = f.geometry.coordinates;
  const code = displayCode(f.object_value, codeForMapillaryValue(f.object_value));
  if (f.object_type !== "trafficsign" || !code || !supportedFace(code) || f.aligned_direction === undefined) continue;
  if (lat >= north || !onRoute(mapPoint({ lat, lng }))) continue;
  found.push({
    id: f.id,
    lat: Number(lat.toFixed(7)),
    lng: Number(lng.toFixed(7)),
    value: f.object_value,
    code,
    // Mapillary gives the direction the face looks to.
    heading: Math.round((f.aligned_direction + 180) % 360),
    seen: new Date(f.last_seen_at).toISOString().slice(0, 10),
    image: f.images?.data[0]?.id ?? "",
  });
}

// Checked against the photos: wrong class, or a sign that is not one of this road.
const wrong = new Set<string>([
  "313862716816507", // A no-parking zone (290.1), not the single sign 286.
  "483649899521846", // Diversion route U 82, not a one-way street.
  "875984739927601", // Diversion route U 80, the same.
  "1359596838428926", // Temporary signs of roadworks at the A 93 junction.
  "1359596878428922",
  "589464015808903",
  "589464025808902",
]);
// A sign last seen before 2016 is gone when a newer view shows another one of
// its kind (the same first digits) at that place.
const signs = found.filter(
  (s) =>
    !wrong.has(s.id) &&
    !(
      s.seen < "2016" &&
      found.some(
        (n) =>
          n.seen >= "2016" &&
          n.code !== s.code &&
          n.code.slice(0, 2) === s.code.slice(0, 2) &&
          distance(mapPoint(n), mapPoint(s)) < 15 &&
          Math.abs(delta((n.heading * Math.PI) / 180, (s.heading * Math.PI) / 180)) < Math.PI / 4,
      )
    ),
);
const source: SouthSigns = { timestamp: signs.reduce((t, s) => (s.seen > t ? s.seen : t), ""), signs };
await writeFile("public/south-signs.json", JSON.stringify(source));
console.log({ features: features.size, signs: signs.length, leftOut: found.length - signs.length });
