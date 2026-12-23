import { bearing, delta, distance, mapPoint } from "#core/algorithms/roads/geometry.ts";
import type { Point, Tags } from "#core/data/roads.ts";
import { areaKinds, lineKinds, packLine, pointKinds, type AreaKind, type Direction, type LandscapeSource, type LineKind, type Panel, type PointKind, type Town } from "#core/regensburg/landscape.ts";
import type { Element } from "./osmElements.ts";
import { outlines } from "./readSurroundings.ts";

export type Raw = {
  type: "node" | "way" | "relation";
  id: number;
  timestamp: string;
  tags?: Tags;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: { type: string; ref: number; role: string }[];
};

const drivable = /^((motorway|trunk|primary|secondary|tertiary)(_link)?|residential|unclassified|living_street)$/;
const list = (text?: string) => (text ?? "").split(";").map((t) => t.trim());
const filled = (text?: string) => list(text).filter(Boolean);
// A slip in the map data. The town is Kelheim, as on its own town sign.
const spelling: Record<string, string> = { Kehlheim: "Kelheim" };

function panel(to?: string, refs?: string, colours?: string): Panel {
  const names = filled(to).map((n) => spelling[n] ?? n);
  // The colours follow the names one by one.
  const local = list(colours).flatMap((c, i) => (c === "white" && i < names.length ? [i] : []));
  return { to: names, refs: filled(refs), ...(local.length && { local }) };
}

// Everything within reach of the route, straight from the API responses.
export function readLandscape(elements: Raw[], gap: (p: Point) => number): LandscapeSource {
  const nodes = new Map<number, Raw>(),
    ways = new Map<number, Raw>(),
    relations = new Map<number, Raw>();
  for (const e of elements) ({ node: nodes, way: ways, relation: relations })[e.type].set(e.id, e);
  const byId = (m: Map<number, Raw>) => [...m.values()].sort((a, b) => a.id - b.id);
  const at = (n: Raw) => mapPoint({ lat: n.lat!, lng: n.lon! });
  const geometry = (w: Raw) => w.nodes!.map((n) => ({ lat: nodes.get(n)!.lat!, lon: nodes.get(n)!.lon! }));
  const line = (w: Raw) => w.nodes!.map((n) => at(nodes.get(n)!));
  // Outlines can be longer than the corridor is wide.
  const near = (points: Point[], reach: number) =>
    points.some((p, i) => {
      const q = points[i + 1] ?? p;
      const n = Math.ceil(distance(p, q) / 100) || 1;
      return Array.from({ length: n }, (_, k): Point => [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]).some((m) => gap(m) < reach);
    });
  const metres = (value?: string) => Math.round((parseFloat((value ?? "").replace(",", ".")) || 0) * 10);

  const streets = byId(ways).filter((w) => drivable.test(w.tags?.highway ?? ""));
  type Arm = { way: Raw; index: number; step: 1 | -1; yaw: number };
  const arms = new Map<number, Arm[]>();
  for (const way of streets)
    way.nodes!.forEach((n, index) => {
      for (const step of [1, -1] as const) {
        const next = way.nodes![index + step];
        if (next === undefined) continue;
        if (!arms.has(n)) arms.set(n, []);
        arms.get(n)!.push({ way, index, step, yaw: bearing(at(nodes.get(n)!), at(nodes.get(next)!)) });
      }
    });
  const single = (w: Raw) => w.tags!.oneway === "yes" || /^motorway/.test(w.tags!.highway!) && w.tags!.oneway !== "no" || w.tags!.junction === "roundabout";
  const limitAt = (n: number) => {
    const { tags = {} } = nodes.get(n)!;
    return tags.traffic_sign === "city_limit" && tags.name && !tags.name.includes("/") ? tags.name : undefined;
  };

  // The first town sign that drivers meet who follow this way to its end.
  function firstTown(start: Raw) {
    const main = (w: Raw) => /^(A|B) /.test(w.tags!.ref ?? "") && !/_link$/.test(w.tags!.highway!);
    const seen = new Set<number>();
    const open: [cost: number, node: number][] = [[0, start.nodes!.at(-1)!]];
    while (open.length) {
      open.sort((a, b) => a[0] - b[0]);
      const [cost, node] = open.shift()!;
      if (seen.has(node) || cost > 1500) continue;
      seen.add(node);
      const name = limitAt(node);
      if (name) return name;
      for (const { way, index, step } of arms.get(node) ?? []) {
        if (main(way) || (step < 0 && single(way))) continue;
        const next = way.nodes![index + step]!;
        open.push([cost + distance(at(nodes.get(node)!), at(nodes.get(next)!)), next]);
      }
    }
    return;
  }

  const directions: Direction[] = [];
  for (const way of streets) {
    const tags = way.tags!;
    for (const reverse of [false, true]) {
      if (reverse && single(way)) continue;
      const own = (name: string) => tags[name + (reverse ? ":backward" : ":forward")] ?? (reverse ? undefined : tags[name]);
      const byLane = own("destination:lanes")?.split("|") ?? [];
      const base = { way: way.id, ...(reverse && { reverse: true as const }) };
      if (byLane.length > 1) {
        const pick = (name: string, i: number) => own(name + ":lanes")?.split("|")[i] ?? own(name);
        const panels: Panel[] = [];
        byLane.forEach((to, i) => {
          const next = panel(to, pick("destination:ref", i), pick("destination:colour", i));
          const last = panels.at(-1);
          if (last && last.to.join() === next.to.join() && last.refs.join() === next.refs.join()) last.lanes!++;
          else panels.push({ ...next, lanes: 1 });
        });
        directions.push({ ...base, panels, overhead: true });
        continue;
      }
      const made = panel(own("destination"), own("destination:ref"), own("destination:colour"));
      if (made.to.length || made.refs.length) directions.push({ ...base, panels: [made] });
      // An exit of the B 16 without mapped text: follow it to its first town.
      else if (!reverse && /_link$/.test(tags.highway!) && single(way) && arms.get(way.nodes![0]!)!.some((a) => a.way.tags!.ref === "B 16" && !/_link$/.test(a.way.tags!.highway!))) {
        const town = firstTown(way);
        if (town) directions.push({ ...base, panels: [{ to: [town], refs: [] }], inferred: true });
      }
    }
  }

  // Which way the town lies: towards the next limit of the same town, and
  // away from the limit of another one.
  function nextLimit(from: Arm) {
    let arm = from,
      gone = 0;
    while (gone < 4000) {
      const node = arm.way.nodes![arm.index + arm.step]!;
      gone += distance(at(nodes.get(arm.way.nodes![arm.index]!)!), at(nodes.get(node)!));
      const name = limitAt(node);
      if (name) return name;
      const back = bearing(at(nodes.get(node)!), at(nodes.get(arm.way.nodes![arm.index]!)!));
      const next = arms.get(node)!.filter((a) => Math.cos(a.yaw - back) < -0.5).sort((a, b) => Math.cos(a.yaw - back) - Math.cos(b.yaw - back))[0];
      if (!next) return;
      arm = next;
    }
    return;
  }
  const towns: Town[] = [];
  for (const node of byId(nodes)) {
    const name = limitAt(node.id);
    if (!name) continue;
    const here = arms.get(node.id) ?? [];
    let yaw: number | undefined;
    if (here.length === 2) {
      const votes = here.map((a) => {
        const next = nextLimit(a);
        return next === undefined ? 0 : next === name ? 1 : -1;
      });
      const [a, b] = [votes[0]! - votes[1]!, Math.abs(delta(here[0]!.yaw, here[1]!.yaw + Math.PI))];
      if (a && b < 0.8) yaw = here[a > 0 ? 0 : 1]!.yaw;
    }
    towns.push({ node: node.id, name, ...(yaw !== undefined && { yaw: Number(yaw.toFixed(3)) }) });
  }

  const source: LandscapeSource = {
    timestamp: [...nodes.values(), ...ways.values()].reduce((last, e) => (e.timestamp > last ? e.timestamp : last), ""),
    directions,
    towns,
    lines: [],
    points: [],
    wires: [],
    areas: [],
    roofs: [],
  };
  const addLine = (kind: LineKind, height: number, points: Point[]) => source.lines.push([lineKinds.indexOf(kind), height, packLine(points)]);
  for (const w of byId(ways)) {
    const { tags = {} } = w;
    const { barrier, railway, waterway, power } = tags;
    if (!(barrier || railway || waterway || power || tags.man_made)) continue;
    const points = line(w);
    if (!near(points, power ? 1200 : 400)) continue;
    const height = metres(tags.height);
    const sunk = !!tags.tunnel || Number(tags.layer) < 0;
    if (barrier === "wall" && tags.wall === "noise_barrier") addLine("screen", height, points);
    // Boards of wood along a main road keep out noise as well.
    else if (barrier === "wall" && tags.material === "wood") addLine("timber", height, points);
    else if (barrier === "fence" || barrier === "guard_rail") addLine("fence", height, points);
    if (railway === "rail" && !sunk) addLine("rail", 0, points);
    if (/^(stream|drain|ditch|river|canal)$/.test(waterway ?? "") && !sunk) addLine("stream", metres(tags.width), points);
    if (tags.man_made === "gantry") addLine("gantry", 0, points);
    if (power === "portal") addLine("portal", 0, points);
    if (power === "line" || power === "minor_line") {
      const held = w.nodes!.filter((n) => /^(tower|pole|portal|catenary_mast)$/.test(nodes.get(n)!.tags?.power ?? ""));
      if (held.length > 1 && tags.location !== "underground") source.wires.push([power === "line" ? 1 : 0, packLine(held.map((n) => at(nodes.get(n)!)))]);
    }
  }
  for (const n of byId(nodes)) {
    const { tags = {} } = n;
    const p = at(n);
    if (gap(p) > (tags.power ? 1200 : 400)) continue;
    const type = tags["tower:type"];
    let kind: PointKind | undefined;
    if (tags.power === "tower") kind = "tower";
    else if (tags.power === "pole" || tags.power === "portal") kind = "pole";
    else if (tags.power === "catenary_mast") kind = "catenary";
    else if (tags.advertising === "column") kind = "column";
    else if (tags.advertising === "billboard") kind = "billboard";
    else if (tags.historic === "wayside_cross" || tags.historic === "wayside_shrine" || tags.man_made === "cross") kind = "cross";
    else if (tags.man_made === "flagpole") kind = "flag";
    else if (tags.man_made === "mast" || tags.man_made === "tower")
      kind = type === "lighting" ? "lamp" : type === "advertising" ? "advert" : parseFloat(tags.height ?? "") > 80 ? "landmark" : tags["tower:construction"] === "lattice" ? "lattice" : "antenna";
    if (kind) source.points.push([pointKinds.indexOf(kind), Number(p[0].toFixed(1)), Number(p[1].toFixed(1)), metres(tags.height)]);
  }

  const uses: [RegExp, AreaKind][] = [
    [/^landuse=(farmland|plant_nursery)$/, "field"],
    [/^(landuse=(meadow|greenfield)|natural=grassland)$/, "meadow"],
    [/^(landuse=(grass|village_green|recreation_ground)|leisure=park)$/, "lawn"],
    [/^landuse=(orchard|vineyard)$/, "orchard"],
    [/^(landuse=forest|natural=wood)$/, "forest"],
    [/^natural=(scrub|heath)$/, "scrub"],
    [/^amenity=parking$/, "tarmac"],
    [/^landuse=(industrial|commercial|retail|farmyard)$/, "yard"],
    [/^landuse=cemetery$/, "cemetery"],
    [/^(landuse=(allotments|residential|flowerbed|religious)|leisure=garden)$/, "garden"],
    [/^leisure=pitch$/, "pitch"],
    [/^landuse=railway$/, "gravel"],
    [/^landuse=(construction|brownfield)$/, "soil"],
    [/^(natural=(water|wetland)|landuse=basin)$/, "water"],
    [/^generator:source=solar$/, "solar"],
  ];
  const shapes: Element[] = [
    ...byId(ways).filter((w) => w.nodes!.length > 3 && w.nodes![0] === w.nodes!.at(-1)).map((w) => ({ ...w, geometry: geometry(w) })),
    ...byId(relations)
      .filter((r) => r.tags?.type === "multipolygon")
      .map((r) => ({ ...r, members: r.members!.map((m) => ({ role: m.role, ...(m.type === "way" && ways.has(m.ref) && { geometry: geometry(ways.get(m.ref)!) }) })) })),
  ];
  const fuel = elements.filter((e) => e.tags?.amenity === "fuel").map((e) => (e.type === "node" ? at(e) : e.type === "way" ? line(e)[0]! : undefined));
  for (const e of shapes) {
    const { tags = {} } = e;
    const kind = tags.location === "roof" ? undefined : uses.find(([test]) => ["landuse", "natural", "leisure", "amenity", "generator:source"].some((k) => test.test(k + "=" + tags[k])))?.[1];
    const underground = tags.parking === "underground" || tags.parking === "multi-storey" || Number(tags.layer) < 0;
    // A platform high up on a tower, not a house of that height.
    const floating = !!tags.building && metres(tags.min_height) > 200;
    if ((kind && !underground && !tags.building) || tags.building === "roof" || floating)
      for (const ring of outlines(e)) {
        if (!near(ring, 400)) continue;
        if (floating) source.roofs.push([metres(tags.min_height), packLine(ring.slice(0, -1))]);
        else if (tags.building === "roof") {
          const open = ring.slice(0, -1);
          const pumps = fuel.some((p) => p && open.some((q) => distance(p, q) < 45));
          source.roofs.push([metres(tags.height) || (pumps ? 52 : 38), packLine(open)]);
        } else source.areas.push([areaKinds.indexOf(kind!), packLine(ring.slice(0, -1))]);
      }
  }
  return source;
}
