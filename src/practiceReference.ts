import { approachMap } from "./approaches.ts";
import { distance, mapPoint, type MapData, type Point } from "./roads.ts";
import type { Traffic } from "./traffic.ts";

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
  const ids = {
    "274-30": "1882515495770463",
    "205": "658428857270684",
    "206": "889368270007277",
    "215": "658428837270686",
    "306": "1087040799953918",
    "350": "328598385331336",
  };
  const signs = Object.fromEntries(
    Object.entries(ids).map(([code, id]) => {
      const s = traffic.signs.find((m) => m.id === id && m.code === code);
      const candidate = s?.candidateWay && roads.get(s.candidateWay);
      if (!s?.observed || !candidate)
        throw Error("Missing practice sign " + code + " (" + id + ")");
      return [
        code,
        {
          id,
          way: candidate.id,
          name: candidate.name,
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
    block: blockLink.metres,
    blockLink,
    yieldLink,
  };
}
