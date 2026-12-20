import type { TransactionSql } from "postgres";
import type { Observation } from "#core/data/traffic.ts";

// Retain the source observation. The groups are rebuilt against the same
// version's directed edges, never inferred from the number of detections.
export async function controlObservations(
  sql: TransactionSql,
): Promise<Observation[]> {
  const rows = await sql`
    with refs as (
      select r.node_id, json_agg(json_strip_nulls(json_build_object(
        'way', r.way_id,
        'reverse', case when r.direction in ('forward','backward')
           then (r.direction = 'backward') <> coalesce(w.tags->>'oneway' = '-1',false)
        end
      )) order by r.way_id,r.position_on_way) as ways
      from osm_road_controls r
      join osm_features w on w.kind='way' and w.id=r.way_id
      where r.control->>'highway' in ('traffic_signals','stop','give_way','crossing')
      group by r.node_id
    )
    select t.id,t.lat,t.lng,t.value,t.source,refs.ways,
      case when t.source='osm_node' and t.details->>'highway' in ('crossing','stop','give_way')
        then t.details->>'highway' else t.category end as category,
      t.details->>'crossing' as crossing,
      case when t.category='signal_head' and t.value like '%-front'
        then t.details->>'aligned_direction' end as facing
    from traffic_inventory t
    left join refs on t.source='osm_node' and refs.node_id::text=t.id
    where t.category in ('signal_head','signal_node','mini_roundabout','sign_observation','lane_arrow')
       or (t.source='osm_node' and t.details->>'highway' in ('crossing','stop','give_way'))
       or (t.category='marking' and t.value in
         ('marking--discrete--stop-line','marking--discrete--give-way-line','marking--discrete--yield-line','marking--discrete--crosswalk-zebra'))
    order by t.source,t.id`;
  return rows.map(
    ({ id, lat, lng, category, value, source, ways, crossing, facing }) => {
      const observation: Observation = {
        id,
        lat,
        lng,
        category,
        value,
        source,
      };
      if (ways) observation.ways = ways;
      if (crossing) observation.crossing = crossing;
      if (facing !== null && Number.isFinite(Number(facing)))
        observation.heading = (Number(facing) + 540) % 360;
      return observation;
    },
  );
}
