import { approachMap } from "../algorithms/roads/approaches.ts";
import { distance, mapPoint } from "../algorithms/roads/geometry.ts";
import { roadNetwork } from "../algorithms/roads/network.ts";
import type { MapData, Point } from "../data/roads.ts";
import type { Marker, Traffic } from "../data/traffic.ts";

const round = (n: number) => Math.round(n * 10) / 10;

// Pin sample IDs, not copied geometry. Refuse changed topology or missing
// observations instead of silently sourcing a different intersection.
export function derivePracticeReference(city: MapData, traffic: Traffic) {
  const model = approachMap(city, traffic);
  const roads = new Map(city.roads.map((r) => [r.id, r]));
  function sample(
    way: number,
    node: number,
    kind: "stop" | "yield" | "signal" | "zebra",
  ) {
    const road = roads.get(way);
    const control = road?.controls?.find((c) => c.node === node);
    const match =
      kind === "zebra"
        ? road?.crossings?.some((c) => c.node === node && c.zebra)
        : control &&
          (control.stop ? "stop" : control.yield ? "yield" : "signal") === kind;
    const i = road?.nodeIds?.indexOf(node) ?? -1;
    const reverse = control?.reverse ?? false;
    const edge = model.junctions.edge(way, reverse ? i : i - 1, reverse);
    const path = edge && model.preview(edge);
    const shape = kind === "signal" ? "cross" : "t";
    if (!road || !match || path?.junction.kind !== shape)
      throw Error("Practice reference changed: " + kind + " node " + node);
    const point = road.points[i]!;
    return {
      way,
      name: road.name,
      node,
      point,
      reverse,
      junction: path.junction.node,
      metres: round(path.remaining(point)),
      exits: path.junction.exits.map((e) => e.road.id),
    };
  }
  const signal = sample(899204673, 12813805064, "signal");
  const giveWay = sample(9931302, 9335224450, "yield");
  const stop = sample(27861624, 9789667356, "stop");
  const zebra = sample(144116990, 3651425193, "zebra");

  // Both of these arms depart the sampled signal. The other sites are
  // separate examples, not adjacent stops on a real examination route.
  function link(way: number, to: number) {
    const edge = model.graph.edges.find(
      (e) => e.road.id === way && e.from === signal.junction,
    );
    const path = edge && model.preview(edge);
    if (!edge || !signal.exits.includes(way) || path?.junction.node !== to)
      throw Error("Practice connection changed: " + way);
    const point = edge.road.points[edge.i + Number(edge.reverse)]!;
    return {
      way,
      name: edge.road.name,
      from: signal.junction,
      to,
      metres: round(path.remaining(point)),
    };
  }
  const blockLink = link(898365245, 33805956);
  const yieldLink = link(899204672, giveWay.junction);
  // Two independent grade samples keep the synthetic district gently
  // sloped without copying raw elevation noise into short junctions.
  const { height } = roadNetwork(city);
  function streetSample(way: number) {
    const r = roads.get(way);
    if (!r) throw Error("Missing street reference: " + way);
    const metres = r.points
      .slice(1)
      .reduce((sum, p, i) => sum + distance(r.points[i]!, p), 0);
    const rise = height(r.points.at(-1)!) - height(r.points[0]!);
    if (!metres || !Number.isFinite(rise) || Math.abs(rise / metres) > 0.03)
      throw Error("Review terrain profile on " + way);
    return {
      way,
      name: r.name,
      metres: round(metres),
      rise: Math.round(rise * 100) / 100,
    };
  }
  const grades = {
    east: streetSample(188500552),
    south: streetSample(blockLink.way),
  };
  const alley = streetSample(5122235);
  const living = streetSample(5082130);
  const zone = streetSample(5082137);
  const underpass = streetSample(9931143);
  const quiet = roads.get(living.way)!;
  const local = roads.get(zone.way)!;
  const below = roads.get(underpass.way)!;
  if (
    quiet.kind !== "living_street" ||
    quiet.rules?.maxspeed !== "walk" ||
    local.rules?.["maxspeed:type"] !== "DE:zone30" ||
    local.rules.maxspeed !== "30" ||
    !below.tunnel ||
    below.layer !== -1 ||
    below.lanes !== 2 ||
    underpass.metres < 20 ||
    underpass.metres > 32
  )
    throw Error("Review local street and underpass samples");
  const sideStreet = roads.get(alley.way)!;
  if (
    sideStreet.lanes !== 1 ||
    !model.graph.allows(alley.way, false) ||
    model.graph.allows(alley.way, true) ||
    sideStreet.rules?.maxspeed !== "30" ||
    alley.metres < 75 ||
    alley.metres > 105
  )
    throw Error("Review one-way street reference " + alley.way);

  const way = 1070554518;
  const circle = model.junctions.rings.find((r) => r.ways.includes(way));
  const road = roads.get(way);
  if (
    !road ||
    !circle?.closed ||
    circle.ways.length !== 1 ||
    circle.entrances.length !== 3 ||
    circle.exits.length !== 3
  )
    throw Error("Practice roundabout changed: " + way);
  const yieldNodes = circle.entrances.map((e) => {
    if (
      !e.road.controls?.some(
        (c) => c.yield && c.node === e.from && c.reverse === e.reverse,
      )
    )
      throw Error("Missing give-way control on " + e.road.id);
    return e.from;
  });
  // The closing vertex duplicates the first. Count each ring node once.
  const points = road.points.slice(0, -1);
  const centre: Point = [0, 0];
  for (const [x, z] of points) {
    centre[0] += x / points.length;
    centre[1] += z / points.length;
  }
  const radius = round(
    points.reduce((sum, p) => sum + distance(p, centre), 0) / points.length,
  );
  const ring = {
    ways: circle.ways,
    name: road.name,
    centre,
    radius,
    yieldNodes,
    entrances: circle.entrances.length,
    exits: circle.exits.length,
  };

  // Face examples only. Candidate ways and estimated headings are not
  // verified placements. 205 and 215 come from a different roundabout.
  const pinned: Record<string, string> = {
    "274-30": "1882515495770463",
    "205": "658428857270684",
    "206": "889368270007277",
    "215": "658428837270686",
    "306": "1087040799953918",
    "350": "328598385331336",
    "220-10": "1317566619734339",
    "267": "1993943161209983",
  };
  // Count source records, not unique physical signs. A marker may encode
  // several plates, including its main code again in the explicit stack.
  const records = new Map<string, Marker[]>();
  for (const marker of traffic.signs) {
    for (const code of new Set([marker.code, ...(marker.stack ?? [])])) {
      if (!code) continue;
      if (!records.has(code)) records.set(code, []);
      records.get(code)!.push(marker);
    }
  }
  for (const [code, id] of Object.entries(pinned)) {
    if (
      !records
        .get(code)
        ?.some((m) => m.id === id && m.code === code && m.observed)
    )
      throw Error("Missing practice sign " + code + " (" + id + ")");
  }
  // Prefer an unambiguous road match and a dated sample. IDs break ties
  // deterministically so input ordering cannot select a different sign.
  const rank = (s: Marker) =>
    Number(s.candidateWay !== null && roads.has(s.candidateWay)) * 8 +
    Number(!s.match?.alternatives.length) * 4 +
    Number(s.direction !== "unknown") * 2 +
    Number(!!s.observed);
  const signs = Object.fromEntries(
    [...records.entries()]
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([code, samples]) => {
        const s =
          samples.find((m) => m.id === pinned[code]) ??
          samples.sort(
            (a, b) =>
              rank(b) - rank(a) ||
              (b.observed ?? "").localeCompare(a.observed ?? "", "en") ||
              a.id.localeCompare(b.id, "en"),
          )[0]!;
        return [
          code,
          {
            count: samples.length,
            mainCount: samples.filter((m) => m.code === code).length,
            id: s.id,
            source: s.id.startsWith("osm-") ? "osm_node" : "mapillary",
            way: s.candidateWay,
            name:
              s.candidateWay === null
                ? ""
                : (roads.get(s.candidateWay)?.name ?? ""),
            observed: s.observed,
            direction: s.direction,
            point: mapPoint(s),
          },
        ] as const;
      }),
  );
  return {
    ring,
    signal,
    stop,
    yield: giveWay,
    zebra,
    signs,
    signRecords: traffic.signs.length,
    grades,
    alley,
    living,
    zone,
    underpass,
    block: blockLink.metres,
    blockLink,
    yieldLink,
  };
}
