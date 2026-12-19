import type postgres from "postgres";
import type { Road } from "../src/roads.ts";
import type { RoutingData, Tags } from "../src/routing.ts";

type Member = { type: string; role: string; ref: number };
type Source = {
  id: string | number;
  kind: "way" | "relation";
  tags: Tags;
  members?: Member[];
};

const accessKey =
  /^(access|motor_vehicle|motorcar|vehicle|oneway)(:(forward|backward|conditional|lanes|motorcar|motor_vehicle|vehicle))*$/;

export function routingData(roads: Road[], sources: Source[]): RoutingData {
  const byId = new Map(roads.map((r) => [r.id, r]));
  const data: RoutingData = { ways: {}, restrictions: [], unsupported: [] };
  for (const source of sources) {
    const id = Number(source.id);
    const { tags, kind, members = [] } = source;
    if (kind === "way") {
      if (!byId.has(id)) continue;
      const entries = Object.entries(tags).filter(([k]) => accessKey.test(k));
      if (entries.length) data.ways[id] = Object.fromEntries(entries);
      for (const [k, v] of entries) {
        if (
          k.includes(":conditional") ||
          k.includes(":lanes") ||
          (k.startsWith("oneway") &&
            !["yes", "no", "true", "false", "1", "0", "-1"].includes(v))
        )
          data.unsupported.push({ kind, id, reason: k + "=" + v });
      }
      continue;
    }

    const except = tags.except?.split(/[;, ]+/);
    if (
      except?.some((m) => ["motorcar", "motor_vehicle", "vehicle"].includes(m))
    )
      continue;
    const issue = (reason: string) =>
      data.unsupported.push({
        kind,
        id,
        reason,
        wayIds: members.filter((m) => m.type === "way").map((m) => m.ref),
      });
    const rule =
      tags["restriction:motorcar"] ??
      tags["restriction:motor_vehicle"] ??
      tags["restriction:vehicle"] ??
      tags.restriction;
    if (
      Object.keys(tags).some((k) =>
        /^restriction(:(motorcar|motor_vehicle|vehicle))?:conditional$/.test(k),
      )
    ) {
      issue("conditional restriction");
      continue;
    }
    if (!rule) continue; // e.g. restriction:bicycle
    const from = members.find(
      (m) => m.role === "from" && m.type === "way",
    )?.ref;
    const to = members.find((m) => m.role === "to" && m.type === "way")?.ref;
    const via = members.find((m) => m.role === "via" && m.type === "node")?.ref;
    if (members.some((m) => m.role === "via" && m.type === "way"))
      issue("via-way restriction");
    else if (
      !/^(no|only)_(left_turn|right_turn|straight_on|u_turn)$|^no_(entry|exit)$/.test(
        rule,
      )
    )
      issue("unknown restriction " + rule);
    else if (members.length !== 3 || !from || !to || !via)
      issue("unsupported relation members");
    else if (
      !byId.get(from)?.nodeIds?.includes(via) ||
      !byId.get(to)?.nodeIds?.includes(via)
    )
      issue("missing connection");
    else data.restrictions.push({ id, from, to, via, rule });
  }
  return data;
}

export async function exportRouting(
  sql: postgres.TransactionSql,
  roads: Road[],
): Promise<RoutingData> {
  const rows = await sql<Source[]>`
    select id,kind,tags,feature->'members' as members from osm_features
    where (kind='way' and tags ? 'highway') or (kind='relation' and tags->>'type'='restriction')
    order by kind,id`;
  return routingData(roads, rows);
}
