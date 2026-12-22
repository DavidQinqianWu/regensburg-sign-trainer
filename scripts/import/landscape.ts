import { readFile, writeFile } from "node:fs/promises";
import { clamp } from "#core/algorithms/roads/geometry.ts";
import type { Point } from "#core/data/roads.ts";
import { readLandscape, type Raw } from "./readLandscape.ts";

// What stands beside the road from the main station to Bad Abbach, straight
// from the OpenStreetMap API: `npm run data:landscape`, or pass saved
// responses. Needs no database.
const route: Point[] = [
  [-2324, 1714], [-2646, 1745], [-2679, 1674], [-3030, 1589], [-3049, 1897], [-3373, 2350], [-3588, 2898], [-4372, 3711], [-4459, 4294], [-4706, 4716], [-4654, 5353], [-4996, 6620],
  [-5277, 7088], [-5885, 7508], [-6302, 8302], [-6349, 8725], [-6184, 9296], [-6220, 9422], [-6296, 9392], [-6242, 9335], [-6143, 9377], [-5986, 9752], [-6132, 9947], [-6217, 9950], [-6209, 10128],
];
// The API returns at most 50,000 nodes per request.
const boxes = [
  "12.0821,49.0068,12.1036,49.0173",
  "12.0751,48.9982,12.0938,49.0147",
  "12.0647,48.9911,12.0868,49.0062",
  "12.0600,48.9820,12.0764,48.9989",
  "12.0590,48.9726,12.0718,48.9900",
  "12.0548,48.9632,12.0701,48.9801",
  "12.0438,48.9569,12.0663,48.9710",
  "12.0375,48.9479,12.0548,48.9641",
  "12.0374,48.9396,12.0507,48.9551",
  "12.0382,48.9300,12.0560,48.9476",
];
async function load(box: string) {
  const response = await fetch("https://api.openstreetmap.org/api/0.6/map.json?bbox=" + box, { headers: { "User-Agent": "osm-map-import/1.0" } });
  if (!response.ok) throw Error(`${response.status} ${(await response.text()).slice(0, 160)}`);
  return response.text();
}
function gap([x, z]: Point) {
  let best = Infinity;
  for (let i = 1; i < route.length; i++) {
    const [a, b] = [route[i - 1]!, route[i]!];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz));
  }
  return best;
}

const files = process.argv.slice(2);
const elements: Raw[] = [];
const add = (text: string) => {
  for (const e of (JSON.parse(text) as { elements: Raw[] }).elements) elements.push(e);
};
if (files.length) for (const f of files) add(await readFile(f, "utf8"));
else for (const box of boxes) add(await load(box));

const source = readLandscape(elements, gap);
const text = JSON.stringify(source);
await writeFile("public/landscape.json", text);
console.log({
  timestamp: source.timestamp,
  kilobytes: Math.round(text.length / 1000),
  inferred: source.directions.filter((d) => d.inferred).length,
  ...Object.fromEntries(Object.entries(source).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])),
});
