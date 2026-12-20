import course from "./course.json" with { type: "json" };
import { lanesFor, parseLanes, roadWidth } from "../algorithms/roads/lanes.ts";
import { bearing, distance, move } from "../algorithms/roads/geometry.ts";
import type { MapData, Point, Road, RoutingData, Tags } from "../data/roads.ts";
import type { Traffic } from "../data/traffic.ts";

export const practiceReference = course;
type Face = keyof typeof course.signs | "merge-right" | "265-3.8";
// Only the covered length comes from the snapshot. Neither the structure
// nor the clearance/posted limit represents an actual Regensburg bridge.
export const passage = {
  center: [course.block, 56] as Point,
  length: course.underpass.metres,
  clearance: 4.2,
};

// A synthetic layout informed by separate samples. Coordinates are local metres, +Z south.
// Only the marker transport format requires the inverse of mapPoint.
const coordinates = ([x, z]: Point) => ({
  lat: 49.028 - z / 111195,
  lng: 12.13 + x / 72945,
});

// The low repeaters must remain in the driver's view at the stop bar.
// At this setback the masts still stand outside the rounded kerbs.
const signalAdvance = 2.85;
export const practiceSignalPole = (line: Point, yaw: number, edge: number) =>
  move(line, yaw, signalAdvance, edge + 0.53);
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
      kind: tags.highway ?? "residential",
      rules: tags.maxspeed || tags["maxspeed:forward"] ? tags : undefined,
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
  // Half a block to either side, rounded to the nearest ten metres.
  const westDepth = Math.round(extent / 20) * 10;
  const span = extent - 8;
  const linkX = -extent - span;
  const schoolX = linkX - span;
  const setback = Math.max(8, course.yield.metres);
  const radius = Math.round(course.ring.radius * 2);
  const corner = extent - 24;
  const gate = westDepth;
  const stop = extent - course.stop.metres;
  const giveWay = extent - setback;
  const ringLine = radius + 4.5;
  const line = Math.min(10, course.signal.metres);
  const merge = 74;
  const taper = merge - 20;
  const shift = 1.65;
  const gardenX = -extent + course.zone.metres;
  const courtyardX = -75;
  const threeLanes = { lanes: "3", width: "9.9", "lanes:forward": "2" };
  const south = road(
    "彩霞南路",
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
    "彩霞北路",
    [
      [0, 0],
      [0, -line],
      [0, -taper],
      [shift, -merge],
    ],
    { ...threeLanes, "maxspeed:forward": "30" },
  );
  const across = road("虹桥路", [
    [-extent, 0],
    [-giveWay, 0],
    [-55, 0],
    [-line, 0],
    [0, 0],
    [line, 0],
    [extent - ringLine, 0],
    [extent - radius, 0],
  ]);
  const outer = road("环城路", [
    [extent, -radius],
    [extent, -ringLine],
    ...arc(corner, -corner, 24, 0),
    [gate, -extent],
    [shift, -extent],
    [-gate, -extent],
    ...arc(-corner, -corner, 24, -90),
    [-extent, -westDepth],
    [-extent, 0],
    [-extent, westDepth],
    ...arc(-corner, corner, 24, -180),
    [courtyardX, extent],
    [gardenX, extent],
    [0, extent],
    ...arc(corner, corner, 24, -270),
    [extent, ringLine],
    [extent, radius],
  ]);
  road("旭日环岛", arc(extent, 0, radius, 180, 48), {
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

  // Two junctions with the original loop and two more with the connector.
  // Reusing the same points gives all four junctions shared routing nodes.
  const school = road("学园路", [
    [-extent, -westDepth],
    [-extent - setback, -westDepth],
    [linkX, -westDepth],
    ...arc(schoolX + 24, -westDepth + 24, 24, -90),
    [schoolX, 0],
    ...arc(schoolX + 24, westDepth - 24, 24, -180),
    [linkX, westDepth],
    [-extent - setback, westDepth],
    [-extent, westDepth],
  ]);
  const connector = road(
    "银杏路",
    [
      [linkX, -westDepth],
      [linkX, -westDepth + setback],
      [linkX, 0],
      [linkX, westDepth - course.stop.metres],
      [linkX, westDepth],
    ],
    { "turn:lanes:forward": "left;right" },
  );

  // The east end admits traffic. Two tangent bends join an oblique
  // straight, then the west end feeds back onto the ring road.
  const bendZ = -extent - course.alley.metres + 24;
  const returnZ = bendZ - (2 * gate - 48) * Math.tan(Math.PI / 8);
  const alley = road(
    "月牙巷",
    [
      [gate, -extent],
      ...arc(gate - 24, bendZ, 24, 0, 9),
      ...arc(24 - gate, returnZ, 24, -67.5, 15),
      [-gate, -extent - setback],
      [-gate, -extent],
    ],
    {
      lanes: "1",
      "lanes:backward": "0",
      width: "4.2",
      oneway: "yes",
      "turn:lanes:forward": "left;right",
      maxspeed: "30",
    },
  );

  // Fill the existing blocks. Both ends of the shared surface return
  // to ordinary roads. The 30 zone has an unsigned T on its inside.
  const stone = road(
    "石板巷",
    [
      [linkX, 0],
      [linkX + setback, 0],
      [-extent - setback, 0],
      [-extent, 0],
    ],
    {
      highway: "living_street",
      maxspeed: "walk",
      width: "5.6",
      lane_markings: "no",
    },
  );
  const residential = {
    highway: "residential",
    maxspeed: "30",
    "maxspeed:type": "DE:zone30",
    lane_markings: "no",
    width: "6",
  };
  const garden = road(
    "花园街",
    [
      [-extent, westDepth],
      [-giveWay, westDepth],
      [courtyardX, westDepth],
      ...arc(gardenX - 16, westDepth + 16, 16, 0).reverse(),
      [gardenX, giveWay],
      [gardenX, extent],
    ],
    residential,
  );
  const court = road(
    "南苑街",
    [
      [courtyardX, westDepth],
      [courtyardX, giveWay],
      [courtyardX, extent],
    ],
    { ...residential, "turn:lanes:forward": "right" },
  );
  // Keep the scripted Garden Street right-of-way exercise and the ring
  // itself free of spontaneous arrivals. Traffic enters from the approaches.
  for (const r of [
    south,
    north,
    across,
    outer,
    northEnd,
    school,
    connector,
    alley,
    stone,
  ])
    r.trafficSource = true;
  routing.restrictions.push({
    id: 1,
    from: court.id,
    via: court.nodeIds!.at(-1)!,
    to: outer.id,
    toReverse: true,
    rule: "only_right_turn",
  });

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
    const offset =
      code === "222"
        ? -shift
        : (code === "220-10" ? -1 : 1) * (roadWidth(r) / 2 + 0.65);
    const position = move(p, yaw, -advance, offset);
    if (code === "267" && reverse && advance === 0) r.noEntryIndex = index;
    const faces: Face[] = ring ? ["205", "215"] : [code];
    const control = r.controls?.find(
      (c) =>
        advance === 0 &&
        c.node === node &&
        c.reverse === reverse &&
        (c.stop || c.yield),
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
            c === "merge-right"
              ? "simulated"
              : c === "265-3.8"
                ? course.signs["265"].id + "-simulated"
                : course.signs[c].id,
          )
          .join("+"),
      observed: null,
      direction: "manual",
      candidateWay: r.id,
      offset,
      stack: ring ? faces : undefined,
      match:
        code === "267"
          ? undefined
          : {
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
          ...coordinates(move(p, yaw, signalAdvance, 0)),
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
  // Continue the approach limit through the crossing until the posted 50.
  sign(north, 2, false, taper - 40, "274-50");
  sign(across, 3, false, 4.5, "205");
  sign(across, 5, true, 4.5, "205");
  sign(across, 5, true, 62 - line, "131");

  control(northEnd, 1, false, "stop");
  control(south, 1, true, "give_way");
  control(across, 1, true, "give_way");
  for (const [x, z] of [
    [gate, -extent],
    [-gate, -extent],
    [shift, -extent],
    [-extent, -westDepth],
    [-extent, 0],
    [-extent, westDepth],
    [courtyardX, extent],
    [gardenX, extent],
    [0, extent],
  ]) {
    const i = outer.points.findIndex((p) => p[0] === x && p[1] === z);
    for (const reverse of [false, true]) sign(outer, i, reverse, 16, "306");
  }
  control(across, 6, false, "give_way", true);
  control(outer, 1, true, "give_way", true);
  control(outer, outer.points.length - 2, false, "give_way", true);
  const entrance = outer.points.findIndex(
    ([x, z]) => x === gate && z === -extent,
  );
  // The two signs are read from opposite directions on the cross street.
  // Both arrows point north. The blocked end has no incoming driving lane.
  sign(outer, entrance, false, 7, "220");
  sign(outer, entrance, true, 7, "220-10");
  sign(alley, 1, false, course.alley.metres - 24 - 18, "274-30");
  sign(alley, alley.points.length - 2, true, 0, "267");
  control(alley, alley.points.length - 2, false, "give_way");

  const last = school.points.length - 1;
  control(school, 1, true, "give_way");
  control(school, last - 1, false, "give_way");
  control(connector, 1, true, "give_way");
  control(connector, 3, false, "stop");
  for (const i of [2, last - 2])
    for (const reverse of [false, true]) sign(school, i, reverse, 16, "306");

  function zebra(r: Road, index: number) {
    const node = r.nodeIds![index]!;
    (r.crossings ??= []).push({ index, node, zebra: true });
    traffic.observations.push({
      id: String(node),
      ...coordinates(r.points[index]!),
      source: "practice_node",
      category: "crossing",
      value: "crossing",
      crossing: "zebra",
      ways: [{ way: r.id }],
    });
    for (const reverse of [false, true]) sign(r, index, reverse, 2, "350");
  }
  zebra(across, 2);
  zebra(
    school,
    school.points.findIndex(([x, z]) => x === schoolX && z === 0),
  );

  // The school lies inside the U. Both approaches slow before the bend;
  // the signs facing away from school restore the higher limit.
  for (const southSide of [false, true]) {
    const bend = southSide ? last - 3 : 3;
    sign(school, bend, southSide, 54, "136");
    sign(school, bend, southSide, 32, "274-30");
    sign(school, southSide ? last - 2 : 2, !southSide, 42, "274-50");
  }
  sign(school, 2, false, span / 2, "224");
  sign(school, last - 1, false, span / 2 - setback, "224");
  for (const reverse of [false, true])
    sign(connector, 2, reverse, westDepth - 26, "283");

  // Zone plates come in opposing pairs. The exit sign comes before the
  // separate yield line. Do not assign a priority sign to the interior T.
  function gateSigns(r: Road, atStart: boolean, begin: Face, end: Face) {
    const i = atStart ? 1 : r.points.length - 2;
    control(r, i, atStart, "give_way");
    const far = atStart ? i + 1 : i - 1;
    const gap = distance(r.points[i]!, r.points[far]!);
    sign(r, far, !atStart, gap - 6, begin);
    sign(r, i, atStart, 6, end);
  }
  for (const first of [true, false]) {
    gateSigns(stone, first, "325.1", "325.2");
    gateSigns(garden, first, "274.1", "274.2");
  }
  gateSigns(court, false, "274.1", "274.2");
  sign(court, 1, false, 17, "209");

  // The crossing above the ring road is grade-separated, so it has no
  // motor edge and adds no turn. Both approach signs precede the portal.
  const portal = outer.points.length - 2;
  const margin = passage.length / 2 + 6;
  sign(outer, portal, false, passage.center[1] + margin - ringLine, "265-3.8");
  sign(outer, portal - 1, true, corner - passage.center[1] + margin, "265-3.8");
  for (const [z, heading] of [
    [-74, 180],
    [14, 180],
    [46, 0],
    [74, 0],
  ] as const) {
    traffic.signs.push({
      id: "practice-cycle-" + z,
      ...coordinates([-107.9, z]),
      heading,
      code: "237",
      value: "practice:" + course.signs["237"].id,
      observed: null,
      direction: "manual",
      candidateWay: null,
      offset: null,
    });
  }
  // Independent path from the crossing into the playground. This sign
  // faces pedestrians and has no match to a motor vehicle lane.
  traffic.signs.push({
    id: "practice-school-path",
    ...coordinates([schoolX + 6, -1.7]),
    code: "239",
    heading: 90,
    observed: null,
    value: "practice:" + course.signs["239"].id,
    direction: "manual",
    candidateWay: null,
    offset: null,
  });

  // Rescale the measured inclines onto the fictional east/south axes.
  // A single plane keeps every junction, curb and stripe coplanar.
  const { east, south: ns } = course.grades;
  const heightSpacing = 2000;
  const dx = ((heightSpacing / 2) * east.rise) / east.metres;
  const dz = ((heightSpacing / 2) * ns.rise) / ns.metres;
  const city: MapData = {
    roads,
    routing,
    heights: [
      [330 - dx - dz, 330 + dx - dz],
      [330 - dx + dz, 330 + dx + dz],
    ],
    origin: [0.5, 0.5],
    heightSpacing,
  };
  const start = { way: south.id, segment: 1, reverse: false, at: giveWay - 46 };
  return {
    city,
    traffic,
    version: "v5 · 参考快照 " + course.version.slice(0, 12),
    start,
  };
}
