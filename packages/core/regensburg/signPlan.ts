import { supportedFace } from "../data/signFaces.ts";
import { bearing, clamp, distance, local, mapPoint, move } from "../algorithms/roads/geometry.ts";
import { laneWidth, roadWidth } from "../algorithms/roads/lanes.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Marker, Traffic } from "../data/traffic.ts";
import { degree, walk, type Approach } from "./controls.ts";
import { arrives, leaves, limitOf, roadRank, type Arm } from "./roads.ts";

export type PlacedSign = Marker & { origin: "photo" | "osm" | "inferred"; basis: string };

const lngLat = ([x, z]: Point) => ({
  lat: 49.028 - z / 111195,
  lng: 12.13 + x / 72945,
});
const degrees = (yaw: number) => ((((yaw * 180) / Math.PI) % 360) + 360) % 360;

// Along a road in its stored direction.
export function locate(road: Road, p: Point) {
  let best = { segment: 0, ahead: 0, right: 0, yaw: 0, gap: Infinity };
  for (let i = 1; i < road.points.length; i++) {
    const a = road.points[i - 1]!,
      b = road.points[i]!;
    const length = distance(a, b);
    const yaw = bearing(a, b);
    const q = local(p, a, yaw);
    const ahead = clamp(q.ahead, 0, length);
    const gap = Math.hypot(q.right, q.ahead - ahead);
    if (gap < best.gap) best = { segment: i - 1, ahead, right: q.right, yaw, gap };
  }
  return best;
}

// Match photographed priority signs to the junction arm they stand on.
export function observedPriority(signs: Marker[], roads: Map<number, Road>, arms: Map<number, Arm[]>) {
  const found = new Map<string, { kind: "yield" | "stop" | "main"; distance: number }>();
  const kinds: Record<string, "yield" | "stop" | "main"> = {
    "205": "yield",
    "206": "stop",
    "301": "main",
    "306": "main",
  };
  for (const sign of signs) {
    const road = roads.get(sign.candidateWay ?? NaN);
    const kind = (sign.stack ?? [sign.code ?? ""]).map((c) => kinds[c]).find(Boolean);
    const reverse = sign.match?.reverse;
    if (!road || !kind || reverse === null || reverse === undefined) continue;
    const { segment, ahead } = locate(road, mapPoint(sign));
    // Follow the traffic to the next junction.
    let index = segment + (reverse ? 0 : 1);
    const step = reverse ? -1 : 1;
    let run = distance(road.points[index]!, road.points[segment]!);
    run = reverse ? ahead : run - ahead;
    for (;;) {
      const node = road.nodeIds![index]!;
      if (degree(arms.get(node) ?? []) > 2) {
        const key = road.id + ":" + +reverse + ":" + node;
        const known = found.get(key);
        const limit = sign.code === "306" ? 90 : 45;
        if (run < limit && (!known || run < known.distance)) found.set(key, { kind, distance: run });
        break;
      }
      const next = road.points[index + step];
      if (!next || run > 90) break;
      run += distance(road.points[index]!, next);
      index += step;
    }
  }
  return found;
}

export function planSigns(roads: Road[], traffic: Traffic, approaches: Approach[], arms: Map<number, Arm[]>) {
  const byId = new Map(roads.map((r) => [r.id, r]));
  const signs: PlacedSign[] = [];
  const dropped = { road: 0, direction: 0, face: 0, speed: 0, priority: 0, duplicate: 0 };
  const verge = (road: Road) => roadWidth(road) / 2 + (road.setting === "urban" ? 0.55 : 1.3) + (road.kind === "motorway" ? 2.6 : 0);

  function add(sign: Omit<PlacedSign, "lat" | "lng" | "value" | "observed" | "offset">, p: Point) {
    const codes = sign.stack ?? [sign.code!];
    const twin = signs.find((s) => {
      if (s.heading === null || Math.cos(((s.heading - sign.heading!) * Math.PI) / 180) < 0.7) return false;
      if (distance(mapPoint(s), p) > (sign.origin === "photo" ? 9 : 45)) return false;
      return (s.stack ?? [s.code]).some((c) => codes.includes(c!));
    });
    if (twin) {
      dropped.duplicate++;
      return;
    }
    signs.push({ ...sign, ...lngLat(p), value: codes.join("+"), observed: null, offset: null });
  }
  // On the right-hand side of the carriageway, facing the traffic.
  function post(
    road: Road,
    segment: number,
    ahead: number,
    reverse: boolean,
    codes: string[],
    id: string,
    origin: PlacedSign["origin"],
    basis: string,
    offset = verge(road),
    direction: Marker["direction"] = "feature",
  ) {
    const a = road.points[segment]!,
      b = road.points[segment + 1]!;
    const yaw = bearing(a, b);
    const p = move(a, yaw, ahead, reverse ? -offset : offset);
    add(
      {
        id,
        code: codes[0]!,
        ...(codes.length > 1 && { stack: codes }),
        heading: degrees(yaw + (reverse ? Math.PI : 0)),
        direction,
        candidateWay: road.id,
        match: { segment, reverse, lanes: null, alternatives: [], controls: [] },
        origin,
        basis,
      },
      p,
    );
  }

  // A photographed priority sign that contradicts the rule settled for its
  // junction was matched to the wrong road.
  const settled = new Map(
    approaches.map((a) => [a.arm.road.id + ":" + +(a.arm.step === 1) + ":" + a.arm.node, a.rule]),
  );
  function contradicts(sign: Marker, codes: string[], road: Road, reverse: boolean) {
    const kind = codes.some((c) => c === "205" || c === "206") ? "yield" : codes.some((c) => c === "301" || c === "306") ? "main" : undefined;
    if (!kind) return false;
    const { segment } = locate(road, mapPoint(sign));
    const step = reverse ? -1 : 1;
    for (let i = segment + (reverse ? 0 : 1); road.nodeIds![i] !== undefined; i += step) {
      const rule = settled.get(road.id + ":" + +reverse + ":" + road.nodeIds![i]);
      if (rule) return kind === "yield" ? rule === "main" : rule === "yield" || rule === "stop";
    }
    return false;
  }
  for (const sign of traffic.signs) {
    const codes = (sign.stack ?? [sign.code ?? "?"]).filter(supportedFace);
    const road = byId.get(sign.candidateWay ?? NaN);
    if (!codes.length) dropped.face++;
    else if (!road) dropped.road++;
    else if (sign.match?.reverse === null || sign.match?.reverse === undefined) dropped.direction++;
    else if (contradicts(sign, codes, road, sign.match.reverse)) dropped.priority++;
    else {
      const { reverse } = sign.match;
      const spot = locate(road, mapPoint(sign));
      const { limit, zone } = limitOf(road, reverse);
      const number = /^274-(\d+)$/.exec(codes[0]!)?.[1];
      // The limit for this road comes from OSM. A board that says otherwise
      // is either outdated or belongs to another road.
      if ((number && Number(number) !== limit) || (codes[0] === "274.1" && !zone)) {
        dropped.speed++;
        continue;
      }
      const edge = verge(road);
      // Beyond the pavement of a street stands a house, not a sign.
      const reach = edge + (road.setting === "urban" ? 1 : 3);
      const side = reverse ? -spot.right : spot.right;
      const island = codes[0] === "222";
      const oneWay = road.profile?.directionSource === "oneway";
      const offset = island ? (oneWay ? -roadWidth(road) / 2 - 0.9 : 0) : side < -roadWidth(road) / 2 && oneWay ? -clamp(-side, edge, reach) : clamp(side, edge, reach);
      if (island && !oneWay && (!road.marked || roadWidth(road) < 6)) {
        dropped.road++;
        continue;
      }
      post(road, spot.segment, spot.ahead, reverse, codes, sign.id, sign.id.startsWith("osm") ? "osm" : "photo", sign.id.startsWith("osm") ? "OSM 标志点" : sign.direction === "feature" ? "Mapillary 照片识别" : "Mapillary 照片识别，方向按道路估算", offset, sign.direction);
    }
  }

  // A point on an arm, measured away from its junction.
  function along(arm: Arm, metres: number) {
    const parts = [...walk(arms, arm)];
    for (const [i, part] of parts.entries()) {
      // A short arm ends before the usual distance.
      if (part.from + part.length < metres && i < parts.length - 1) continue;
      const at = Math.min(metres - part.from, part.length * 0.8);
      const { road, index, step } = part.arm;
      return step === 1
        ? { road, segment: index, ahead: at, outward: false }
        : { road, segment: index - 1, ahead: part.length - at, outward: true };
    }
    throw Error("An arm has at least one segment");
  }
  const infer = (arm: Arm, metres: number, towards: boolean, codes: string[], basis: string) => {
    const { road, segment, ahead, outward } = along(arm, metres);
    // Away from the junction runs along the points unless step is -1.
    post(road, segment, ahead, towards ? !outward : outward, codes, ["ai", arm.node, road.id, codes[0], +towards].join("-"), "inferred", basis);
  };

  for (const { arm, rule, source, implicit, control } of approaches) {
    if (implicit || rule === "signal" || rule === "equal") continue;
    const ring = arms.get(arm.node)!.some((a) => a.road.roundabout);
    if (rule === "main") {
      if (ring || source !== "inferred" || roadRank(arm.road) < 2 || roadRank(arm.road) > 6) continue;
      const others = arms.get(arm.node)!.filter((a) => roadRank(a.road) >= 1 && roadRank(a.road) < roadRank(arm.road));
      if (others.length) infer(arm, 24, true, ["301"], "道路等级高于支路，推测有优先权");
      continue;
    }
    const codes = ring ? ["215", "205"] : [rule === "stop" ? "206" : "205"];
    const metres = control === undefined ? 8 : distanceTo(arm, control) + 0.4;
    const basis = source === "inferred" ? (ring ? "环岛入口，StVO §8(1a) 的标准组合" : "道路等级低于相交道路，推测需让行") : source === "osm" ? "OSM 让行点" : "照片识别的让行标志";
    const { road, segment, ahead, outward } = along(arm, metres);
    post(road, segment, ahead, !outward, codes, ["line", arm.node, road.id, +outward].join("-"), source === "inferred" ? "inferred" : source, basis);
  }
  function distanceTo(arm: Arm, node: number) {
    for (const part of walk(arms, arm)) if (part.node === node) return part.from + part.length;
    return 8;
  }

  for (const [node, here] of arms) {
    const junction = degree(here) > 2;
    const drivable = here.filter((a) => a.road.kind !== "service");
    for (const arm of drivable) {
      const { road } = arm;
      const others = drivable.filter((a) => a !== arm && a.road !== road);
      const reverse = arm.step === -1; // Leaving the node.
      const link = /_link$/.test(road.kind ?? "");
      if (junction && !leaves(arm) && !road.roundabout && road.kind !== "motorway" && others.some((o) => !/motorway|trunk/.test(o.road.kind ?? "") && arrives(o) && Math.cos(o.yaw - arm.yaw) < 0.75))
        infer(arm, 7, false, ["267"], "单行道的出口端，反向禁止驶入");
      if (!others.length) continue;
      if (leaves(arm)) {
        const mine = limitOf(road, reverse);
        // Compare with the streets a driver can come from.
        const from = others.filter(arrives).map((o) => ({ o, limit: limitOf(o.road, o.step === 1) }));
        const straight = from.find(({ o }) => Math.cos(o.yaw - arm.yaw) < -0.8);
        if (road.kind === "living_street" && from.some(({ o }) => o.road.kind !== "living_street"))
          infer(arm, 5, false, ["325.1"], "地图标为步行优先街区");
        else if (road.kind === "residential" && mine.zone && from.length && from.every(({ limit }) => !limit.zone))
          infer(arm, 6, false, ["274.1"], "从非限速区进入 30 区");
        else if (straight && road.setting !== straight.o.road.setting && road.setting !== "motorway" && straight.o.road.setting !== "motorway" && !link) {
          const entering = road.setting === "urban";
          if (roadRank(road) >= 1 && road.kind !== "residential")
            infer(arm, 4, false, [entering ? "310" : "311"], entering ? "从城外路段进入建成区" : "离开建成区");
          if (!entering && mine.source === "osm" && mine.limit && mine.limit !== 100)
            infer(arm, 30, false, ["274-" + mine.limit], "地图限速在此变化");
        } else if (straight && mine.source === "osm" && mine.limit && !mine.zone && mine.limit >= 10 && straight.limit.limit !== mine.limit && road.kind !== "residential")
          infer(arm, 4, false, ["274-" + mine.limit], "地图限速在此变化");
        else if (junction && mine.source === "osm" && mine.limit && mine.limit >= 60 && others.some((o) => roadRank(o.road) >= 2 && !/_link/.test(o.road.kind ?? "")))
          infer(arm, 30, false, ["274-" + mine.limit], "路口后重复限速");
        if (road.kind === "motorway_link" && others.some((o) => !/motorway/.test(o.road.kind ?? "")))
          infer(arm, 12, false, ["330.1"], "高速公路匝道入口");
      }
      if (arrives(arm)) {
        const mine = limitOf(road, !reverse);
        const to = others.filter(leaves);
        if (road.kind === "living_street" && to.length && to.every((o) => o.road.kind !== "living_street"))
          infer(arm, 6, true, ["325.2"], "离开步行优先街区");
        else if (road.kind === "residential" && mine.zone && to.length && to.every((o) => !limitOf(o.road, o.step === -1).zone && o.road.kind !== "living_street"))
          infer(arm, 14, true, ["274.2"], "离开 30 区");
        if (road.kind === "motorway_link" && to.length && to.every((o) => !/motorway/.test(o.road.kind ?? "")))
          infer(arm, 25, true, ["330.2"], "高速公路匝道出口");
      }
    }
    void node;
  }

  // Refuge islands usually carry a keep-right sign facing either direction.
  for (const road of roads)
    for (const { index, node } of road.crossings ?? []) {
      const p = road.points[index]!;
      if (!road.refuges?.some((r) => distance(r.p, p) < 0.02)) continue;
      if (signs.some((s) => s.code === "222" && distance(mapPoint(s), p) < 12)) continue;
      const axis = roadWidth(road) / 2 - road.forward * laneWidth(road);
      for (const reverse of [false, true]) {
        // The way may end at the crossing. The sign stays on its own way.
        const segment = reverse ? index : index - 1;
        if (!road.points[segment] || !road.points[segment + 1]) continue;
        const length = distance(road.points[segment]!, road.points[segment + 1]!);
        const back = Math.min(3.4, length);
        post(road, segment, reverse ? back : length - back, reverse, ["222"], ["ai", "refuge", node, +reverse].join("-"), "inferred", "OSM 标注的安全岛，按惯例从右侧通过", reverse ? -axis : axis);
      }
    }
  return { signs, dropped };
}
