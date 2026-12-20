import type { TransactionSql } from "postgres";
import { roadNetwork } from "#core/algorithms/roads/network.ts";
import { distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { MapData } from "#core/data/roads.ts";
import type { Traffic, Marker } from "#core/data/traffic.ts";
import { linkSigns, placeSign } from "#core/algorithms/signs/signEvidence.ts";
import { displayCode, osmSignStack } from "#core/data/signs.ts";
import { controlObservations } from "./control-observations.ts";
import { supportedFace } from "#core/data/signFaces.ts";

export async function exportTraffic(
  sql: TransactionSql,
  city: MapData,
): Promise<Traffic> {
  const net = roadNetwork(city);
  const rows =
    await sql`select t.value,t.id,t.lat,t.lng,t.code,t.source,t.category,t.last_seen_at,
     t.details->>'maxspeed' as speed,
     coalesce(t.details->>'traffic_sign:direction',t.details->>'direction') as sign_direction,
     t.details->>'traffic_sign:lanes' as lane_signs,
     c.id::text AS correction_id,c.code AS manual_code,c.heading AS manual_heading,
     (t.details->>'aligned_direction')::float8 as facing,(q.question->'camera'->>'heading')::float8 as camera
     from traffic_inventory t left join quiz_questions q on t.source='mapillary_sign' and t.id=q.id
     left join sign_corrections c on c.sign_id = (case when t.source='osm_node' then 'osm-' else '' end || t.id)
       and c.revoked_at is null
     where source='mapillary_sign' or category='street_lamp' or (source='osm_node' and category='sign' and details->>'highway' is distinct from 'stop') order by source desc,t.id`;
  const result: Traffic = {
    signs: [],
    lamps: [],
    observations: await controlObservations(sql),
  };
  for (const r of rows) {
    const point = {
      id: r.source === "osm_node" ? "osm-" + r.id : r.id,
      lat: r.lat,
      lng: r.lng,
    };
    if (r.category === "street_lamp") {
      if (net.nearest(mapPoint(point)).gap > 12) continue;
      if (result.lamps.some((l) => distance(mapPoint(l), mapPoint(point)) < 5))
        continue;
      result.lamps.push({ ...point, source: r.source });
      continue;
    }
    const stack = r.source === "osm_node" ? osmSignStack(r.value, r.speed) : [];
    const code = r.manual_code ?? stack[0] ?? displayCode(r.value, r.code);
    const heading =
      r.manual_heading ??
      (r.facing === null ? r.camera : (r.facing + 180) % 360);
    const match = placeSign(
      net,
      { ...point, heading },
      r.source === "osm_node"
        ? {
            direction: r.sign_direction,
            reversedWays: city.routing?.ways,
            laneSigns: r.lane_signs,
            value: r.value,
          }
        : undefined,
    );
    const direction: Marker["direction"] =
      r.manual_heading !== null
        ? "manual"
        : r.facing !== null || match.match.mappedDirection
          ? "feature"
          : r.camera !== null
            ? "camera"
            : match.heading === null
              ? "unknown"
              : "estimate";
    result.signs.push({
      ...point,
      value: r.value,
      code,
      observed: r.last_seen_at?.toISOString() ?? null,
      direction,
      ...match,
      ...(stack.length > 1 ? { stack: [code, ...stack.slice(1)] } : {}),
      ...(r.correction_id ? { correctionId: r.correction_id } : {}),
    });
  }
  linkSigns(result.signs, net.controls);
  const display = result.signs.filter((s) => s.code && supportedFace(s.code));
  console.log({
    records: result.signs.length,
    display: display.length,
    estimated: display.filter((s) => s.direction === "estimate").length,
    limits: display.filter((s) => s.code?.startsWith("274")).length,
    lamps: result.lamps.length,
  });
  return result;
}
