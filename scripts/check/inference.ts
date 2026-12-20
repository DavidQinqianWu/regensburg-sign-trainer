import { readFileSync } from "node:fs";
import { approachMap } from "#core/algorithms/roads/approaches.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic } from "#core/data/traffic.ts";
import {
  inferSigns,
  inferredMarkers,
} from "#core/algorithms/signs/signInference.ts";

const city: MapData = JSON.parse(readFileSync("public/city.json", "utf8"));
const traffic: Traffic = JSON.parse(
  readFileSync("public/traffic.json", "utf8"),
);
const { version } = JSON.parse(readFileSync("public/snapshot.json", "utf8"));
const model = approachMap(city, traffic);
const overlay = inferredMarkers(model, traffic);
console.log({
  version,
  placements: overlay.length,
  faces: overlay.reduce((n, m) => n + (m.stack?.length ?? 1), 0),
});

// Hold out explicitly mapped, directed controls. Unobserved sites never
// become negative labels. A comparison is limited to STOP versus yield.
const rows: Record<
  string,
  { sample: number; predicted: number; mismatches: number }
> = {};
for (const road of city.roads) {
  for (const control of road.controls ?? []) {
    if (!control.node || !(control.stop || control.yield)) continue;
    const reverse = control.reverse;
    const j = model.junctions.at(
      road.id,
      control.index - Number(!reverse),
      reverse,
    );
    if (!j || j.incoming.road !== road) continue;
    const key = [j.kind, road.kind, reverse ? "reverse" : "forward"].join("/");
    const row = (rows[key] ??= { sample: 0, predicted: 0, mismatches: 0 });
    row.sample++;
    const masked = {
      ...j,
      incoming: {
        ...j.incoming,
        road: {
          ...road,
          controls: road.controls!.filter((c) => c !== control),
        },
      },
    };
    const sign = inferSigns(masked, []).find(
      (c) => c.code === "205" || c.code === "206",
    );
    if (!sign) continue;
    row.predicted++;
    if (sign.code !== (control.stop ? "206" : "205")) {
      row.mismatches++;
      console.log("Review", road.id, control.node, sign.code);
    }
  }
}
console.table(rows);
console.log(
  "Total",
  Object.values(rows).reduce(
    (a, r) => ({
      sample: a.sample + r.sample,
      predicted: a.predicted + r.predicted,
      mismatches: a.mismatches + r.mismatches,
    }),
    { sample: 0, predicted: 0, mismatches: 0 },
  ),
);
