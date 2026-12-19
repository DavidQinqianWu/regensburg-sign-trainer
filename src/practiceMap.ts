import course from "./course.json" with { type: "json" };
import { lanesFor, parseLanes, roadWidth } from "./lanes.ts";
import {
  bearing,
  distance,
  move,
  type MapData,
  type Point,
  type Road,
} from "./roads.ts";
import type { RoutingData, Tags } from "./routing.ts";
import type { Traffic } from "./traffic.ts";

export const practiceReference = course;
type Face = keyof typeof course.signs | "merge-right" | "222";

// A synthetic layout informed by separate samples. Coordinates are local metres, +Z south.
// Only the marker transport format requires the inverse of roads.mapPoint.
const coordinates = ([x, z]: Point) => ({
  lat: 49.028 - z / 111195,
  lng: 12.13 + x / 72945,
});

// Set the pole beyond the stop bar, on the outside of the rounded kerb.
export const practiceSignalPole = (line: Point, yaw: number, edge: number) =>
  move(line, yaw, 1.48, edge + 0.53);
function arc(
  cx: number,
  cz: number,
  r: number,
  start: number,
  steps = 12,
): Point[] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((start - i * 7.5) * Math.PI) / 180;
    return [
      +(cx + r * Math.cos(a)).toFixed(5),
      +(cz + r * Math.sin(a)).toFixed(5),
    ];
  });
}

export function practiceMap() {
  const traffic: Traffic = { signs: [], observations: [], lamps: [] };
  const roads: Road[] = [];
  const routing: RoutingData = { ways: {}, restrictions: [], unsupported: [] };
  const nodes = new Map<string, number>();
  function road(name: string, points: Point[], tags: Tags = {}): Road {
    const id = roads.length + 1;
    const ring = tags.junction === "roundabout";
    const attributes = {
      lanes: "2",
      "lanes:forward": "1",
      "lanes:backward": ring ? "0" : "1",
      width: "7",
      ...tags,
    };
    routing.ways[id] = attributes;
    const result = {
      id,
      name,
      points,
      kind: "residential",
      roundabout: ring,
      nodeIds: points.map((p) => {
        const key = p.join(",");
        if (!nodes.has(key)) nodes.set(key, 1000 + nodes.size);
        return nodes.get(key)!;
      }),
      ...parseLanes(attributes),
    };
    roads.push(result);
    return result;
  }

  // Fit an observed block onto each axis and double the small ring radius
  // for easier steering. Keep T controls clear of the rounded kerb.
  const extent = course.block;
  const radius = Math.round(course.ring.radius * 2);
  const corner = extent - 24;
  const stop = extent - course.stop.metres;
  const giveWay = extent - Math.max(8, course.yield.metres);
  const ringLine = radius + 4.5;
  const line = Math.min(10, course.signal.metres);
  const merge = 74;
  const taper = merge - 20;
  const shift = 1.65;
  const threeLanes = { lanes: "3", width: "9.9", "lanes:forward": "2" };
  const south = road(
    "南段练习路",
    [
      [0, extent],
      [0, giveWay],
      [0, line],
      [0, 0],
    ],
    {
      ...threeLanes,
      "turn:lanes:forward": "left|through;right",
      "turn:lanes:backward": "left;right",
    },
  );
  const north = road(
    "北段练习路",
    [
      [0, 0],
      [0, -line],
      [0, -taper],
      [shift, -merge],
    ],
    threeLanes,
  );
  const across = road("横向练习路", [
    [-extent, 0],
    [-giveWay, 0],
    [-55, 0],
    [-line, 0],
    [0, 0],
    [line, 0],
    [extent - ringLine, 0],
    [extent - radius, 0],
  ]);
  const outer = road("外围练习路", [
    [extent, -radius],
    [extent, -ringLine],
    ...arc(corner, -corner, 24, 0),
    [shift, -extent],
    ...arc(-corner, -corner, 24, -90),
    [-extent, 0],
    ...arc(-corner, corner, 24, -180),
    [0, extent],
    ...arc(corner, corner, 24, -270),
    [extent, ringLine],
    [extent, radius],
  ]);
  road("东侧环岛", arc(extent, 0, radius, 180, 48), {
    junction: "roundabout",
    oneway: "yes",
    lanes: "1",
    width: "5",
    lane_markings: "no",
  });
  const northEnd = road(
    north.name,
    [
      [shift, -merge],
      [shift, -stop],
      [shift, -extent],
    ],
    { width: "6.6", "turn:lanes:forward": "left;right" },
  );

  north.profile!.endWidth = roadWidth(northEnd);

  function approach(r: Road, index: number, reverse: boolean) {
    const p = r.points[index]!;
    const yaw = bearing(r.points[index + (reverse ? 1 : -1)]!, p);
    return {
      p,
      yaw,
      heading: ((yaw * 180) / Math.PI + 360) % 360,
      node: r.nodeIds![index]!,
    };
  }

  function sign(
    r: Road,
    index: number,
    reverse: boolean,
    advance: number,
    code: Face,
    ring = false,
  ) {
    const { p, yaw, heading, node } = approach(r, index, reverse);
    const offset = code === "222" ? -shift : roadWidth(r) / 2 + 0.65;
    const position = move(p, yaw, -advance, offset);
    const faces: Face[] = ring ? ["205", "215"] : [code];
    const control = r.controls?.find(
      (c) => c.node === node && c.reverse === reverse && (c.stop || c.yield),
    );
    traffic.signs.push({
      id: "practice-" + node + "-" + code + "-" + Number(reverse),
      ...coordinates(position),
      heading,
      code,
      value:
        "practice:" +
        faces
          .map((c) =>
            c === "merge-right" || c === "222"
              ? "simulated"
              : course.signs[c].id,
          )
          .join("+"),
      observed: null,
      direction: "manual",
      candidateWay: r.id,
      offset,
      stack: ring ? faces : undefined,
      match: {
        segment: reverse ? index : index - 1,
        reverse,
        lanes: lanesFor(r, reverse).map((lane) => lane.index),
        alternatives: [],
        controls: control
          ? [
              {
                node,
                way: r.id,
                angle: 0,
                distance: distance(p, position),
                reason: "consistent",
              },
            ]
          : [],
      },
    });
  }

  function control(
    r: Road,
    index: number,
    reverse: boolean,
    category: "stop" | "give_way" | "signal_node",
    ring = false,
  ) {
    const { p, yaw, node, heading } = approach(r, index, reverse);
    (r.controls ??= []).push({
      index,
      node,
      reverse,
      stop: category === "stop",
      yield: category === "give_way",
    });
    traffic.observations.push({
      ...coordinates(p),
      id: String(node),
      category,
      source: "practice_node",
      value: category,
      ways: [{ way: r.id, reverse }],
    });
    if (category === "signal_node") {
      const head = {
        heading,
        category: "signal_head",
        source: "practice",
        value: "signal--general-motor",
      };
      if (r === south)
        traffic.observations.push({
          ...head,
          ...coordinates(move(p, yaw, 1.48, 0)),
          id: "head-left-" + node,
          movement: "left",
        });
      traffic.observations.push({
        ...head,
        ...coordinates(practiceSignalPole(p, yaw, roadWidth(r) / 2)),
        id: "head-" + node,
        movement: r === south ? "straight" : undefined,
      });
    } else
      sign(r, index, reverse, 0, category === "stop" ? "206" : "205", ring);
  }

  control(south, 2, false, "signal_node");
  control(north, 1, true, "signal_node");
  control(across, 3, false, "signal_node");
  control(across, 5, true, "signal_node");
  sign(south, 2, false, 27 - line, "274-30");
  sign(south, 2, false, 4.22, "222");
  sign(south, 2, false, 4.5, "306");
  sign(north, 1, true, 4.5, "306");
  sign(north, 2, false, taper - 23, "merge-right");
  sign(across, 3, false, 4.5, "205");
  sign(across, 5, true, 4.5, "205");

  control(northEnd, 1, false, "stop");
  control(south, 1, true, "give_way");
  control(across, 1, true, "give_way");
  for (const [x, z] of [
    [shift, -extent],
    [-extent, 0],
    [0, extent],
  ]) {
    const i = outer.points.findIndex((p) => p[0] === x && p[1] === z);
    for (const reverse of [false, true]) sign(outer, i, reverse, 16, "306");
  }
  control(across, 6, false, "give_way", true);
  control(outer, 1, true, "give_way", true);
  control(outer, outer.points.length - 2, false, "give_way", true);

  const crossing = across.nodeIds![2]!;
  across.crossings = [{ index: 2, node: crossing, zebra: true }];
  traffic.observations.push({
    id: String(crossing),
    ...coordinates(across.points[2]!),
    source: "practice_node",
    category: "crossing",
    value: "crossing",
    crossing: "zebra",
    ways: [{ way: across.id }],
  });
  for (const reverse of [false, true]) sign(across, 2, reverse, 2, "350");

  const city: MapData = {
    roads,
    routing,
    heights: [
      [330, 330],
      [330, 330],
    ],
    origin: [0, 0],
  };
  const start = { way: south.id, segment: 1, reverse: false, at: giveWay - 46 };
  return {
    city,
    traffic,
    version: "v2 · 参考快照 " + course.version.slice(0, 12),
    start,
  };
}
