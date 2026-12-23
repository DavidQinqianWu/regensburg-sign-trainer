import { bearing, clamp, delta, distance, local, mapPoint, move } from "../algorithms/roads/geometry.ts";
import { roadWidth } from "../algorithms/roads/lanes.ts";
import type { Point, Road } from "../data/roads.ts";
import type { Network } from "../algorithms/roads/network.ts";
import type { Regensburg } from "./city.ts";
import { tileSize } from "./roadMesh.ts";
import { arrives, collectArms, roadRank, type Arm } from "./roads.ts";
import { heightOn, levelGap, type Strip } from "./surface.ts";
import { landmarkKinds, unpackLine, type LandmarkKind, type SurroundingsSource } from "./surroundings.ts";
import { waterLevel } from "./terrain.ts";
import type { BusStop } from "../algorithms/traffic/busStops.ts";

// Sizes in metres. A real street plate is 0.25 high. These are half as big
// again, because a screen shows far less detail than the eye.
export const plateHeight = 0.36;
export type NamePlate = {
  name: string;
  /** The plate starts at the pole and follows its street in this direction. */
  yaw: number;
  width: number;
  /** Height of the middle above the foot of the pole. */
  up: number;
};
export type NamePole = { p: Point; y: number; node: number; plates: NamePlate[] };
export type NameBoard = {
  p: Point;
  y: number;
  /** Direction of somebody reading the front. The road is on the left. */
  yaw: number;
  kind: LandmarkKind;
  name: string;
  lines: string[];
  /** On its own posts, sticking out from a facade, or flat on a facade. A bus
   * stop that already has its traffic sign only gets the plate below it. */
  mount: "stop" | "plate" | "totem" | "posts" | "bracket" | "facade";
  width: number;
  height: number;
  up: number;
  /** Where the buses of this stop halt, on a segment in its stored direction. */
  stop?: BusStop;
};
type Post = { p: Point; keep: number; yaw?: number };

// Reference numbers such as "B 16" are not street names, and nobody finds
// their way by the name of an escape route.
const reference = /^[A-Z][A-Za-z]{0,2} ?\d+[a-z]?$/;
export function streetName(road: Road) {
  if (!road.name || road.setting === "motorway" || reference.test(road.name) || /Fluchtweg/.test(road.name)) return "";
  if (/^(motorway|trunk_link|track|path)/.test(road.kind ?? "")) return "";
  return road.name;
}

function grid<A>(size: number) {
  const cells = new Map<number, A[]>();
  const key = (i: number, j: number) => (i + 5000) * 10007 + j + 5000;
  const at = (n: number) => Math.floor(n / size);
  return {
    add(item: A, x0: number, z0: number, x1 = x0, z1 = z0) {
      for (let i = at(x0); i <= at(x1); i++)
        for (let j = at(z0); j <= at(z1); j++) {
          const cell = cells.get(key(i, j));
          if (cell) cell.push(item);
          else cells.set(key(i, j), [item]);
        }
    },
    some([x, z]: Point, reach: number, test: (item: A) => boolean) {
      for (let i = at(x - reach); i <= at(x + reach); i++)
        for (let j = at(z - reach); j <= at(z + reach); j++) if (cells.get(key(i, j))?.some(test)) return true;
      return false;
    },
    near(p: Point, reach: number) {
      const out: A[] = [];
      this.some(p, reach, (item) => !out.push(item));
      return out;
    },
  };
}

// The posts of a signal: right of the approach, and also left of it on wide
// one-way streets. Beside a second street they move out, or back a little.
export function signalPoles(net: Network, c: Network["controls"][number]) {
  if (c.stop || c.giveWay || !c.lanes) return [];
  const sides = c.lanes > 1 && c.road.profile?.directionSource === "oneway" ? [1, -1] : [1];
  return sides.flatMap((side) => {
    for (const back of [0, 1.5, 3, 5, 8, 11, 15, 20])
      for (const out of [0, 0.5, 1, 1.7, 2.5, 3.5, 4.5]) {
        const p = move(c.point, c.yaw, 0.3 - back, side * (c.edge + 0.75 + out));
        if (!net.paved?.(p, c.road)) return [{ p, side, out: c.edge + 0.75 + out }];
      }
    return [];
  });
}

// Everything that a new post has to keep clear of.
export function createSites({ surface, mesher, terrain, traffic, net, lamps, city }: Regensburg, source: SurroundingsSource) {
  const posts = grid<Post>(20);
  const addPost = (post: Post) => posts.add(post, ...post.p);
  for (const s of traffic.signs) addPost({ p: mapPoint(s), keep: 1.6, yaw: ((s.heading ?? 0) * Math.PI) / 180 });
  for (const c of net.controls)
    for (const { p } of signalPoles(net, c)) addPost({ p, keep: 1.6, yaw: c.yaw });
  for (const p of lamps) addPost({ p, keep: 0.6 });
  for (const p of source.trees) addPost({ p, keep: 0.9 });

  const cycling = grid<[Point, Point, number]>(20);
  for (const path of city.paths ?? [])
    if (path.kind !== "sidewalk")
      path.points.slice(1).forEach((b, i) => {
        const a = path.points[i]!,
          r = path.width / 2;
        cycling.add([a, b, r], Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r);
      });

  // Most outlines are never looked at, so unpack them only when needed.
  const houses = grid<{ k: number; x0: number; z0: number; x1: number; z1: number }>(24);
  const outlines = new Map<number, Point[]>();
  const outline = (k: number) => {
    let line = outlines.get(k);
    if (!line) outlines.set(k, (line = unpackLine(source.buildings[k]![5])));
    return line;
  };
  source.buildings.forEach(([, , , , , packed], k) => {
    let x = 0,
      z = 0,
      [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < packed.length; i += 2) {
      x += packed[i]!;
      z += packed[i + 1]!;
      [x0, z0, x1, z1] = [Math.min(x0, x), Math.min(z0, z), Math.max(x1, x), Math.max(z1, z)];
    }
    [x0, z0, x1, z1] = [x0 / 10, z0 / 10, x1 / 10, z1 / 10];
    houses.add({ k, x0, z0, x1, z1 }, x0, z0, x1, z1);
  });
  function fromSegment([x, z]: Point, a: Point, b: Point) {
    const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
    const t = clamp(((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz || 1), 0, 1);
    return Math.hypot(x - a[0] - t * ux, z - a[1] - t * uz);
  }
  function inHouse(p: Point, margin: number) {
    return houses.some(p, margin, ({ k, x0, z0, x1, z1 }) => {
      if (p[0] < x0 - margin || p[0] > x1 + margin || p[1] < z0 - margin || p[1] > z1 + margin) return false;
      const line = outline(k);
      let inside = false;
      for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
        const [a, b] = [line[i]!, line[j]!];
        if (margin && fromSegment(p, a, b) < margin) return true;
        if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
      }
      return inside;
    });
  }
  function strips(p: Point, y: number) {
    const out: { s: Strip; gap: number; right: number; along: number }[] = [];
    for (const s of surface.near(...p)) {
      const [dx, dz] = [p[0] - s.x, p[1] - s.z];
      const ahead = dx * s.ux + dz * s.uz;
      const along = clamp(ahead, 0, s.length);
      if (Math.abs(heightOn(s, along) - y) > levelGap) continue;
      const right = dz * s.ux - dx * s.uz;
      out.push({ s, along, right, gap: Math.hypot(right, ahead - along) - s.half });
    }
    return out;
  }
  // Off every carriageway and cycle path, on dry land and out of doors.
  function free(p: Point, y: number, edge: number, wall: number) {
    let road: Road | undefined,
      nearest = Infinity;
    for (const s of surface.near(...p)) {
      const [dx, dz] = [p[0] - s.x, p[1] - s.z];
      const right = dz * s.ux - dx * s.uz;
      if (Math.abs(right) > s.half + 8) continue;
      const ahead = dx * s.ux + dz * s.uz;
      const along = clamp(ahead, 0, s.length);
      const gap = Math.hypot(right, ahead - along) - s.half;
      if (gap > 8 || Math.abs(heightOn(s, along) - y) > levelGap) continue;
      if (gap < edge) return false;
      for (const side of s.road.profile?.sides ?? [])
        if (side.kind === "cycleway" && gap < 6 && Math.abs(right - side.offset) < side.width / 2 + 0.25) return false;
      if (gap < nearest) [road, nearest] = [s.road, gap];
    }
    if (cycling.some(p, 0.3, ([a, b, r]) => fromSegment(p, a, b) < r + 0.3)) return false;
    if (inHouse(p, wall) || waterLevel(terrain, p) !== undefined) return false;
    return !road || !mesher.paved(p, road);
  }
  // Leave room around other posts, and never stand between a traffic sign and
  // the drivers it is meant for: a wedge that opens towards their lane.
  function clear(points: Point[]) {
    return !points.some((point) =>
      posts.some(point, 35, ({ p, keep, yaw }) => {
        const gap = distance(p, point);
        if (gap < keep) return true;
        if (yaw === undefined || gap > 35) return false;
        const { ahead, right } = local(point, p, yaw);
        return ahead < 0.2 && right < 0.55 && right > -0.5 + 0.35 * ahead;
      }),
    );
  }
  // The pavement lies just above the road, open ground a little below it.
  function foot(p: Point, y: number, gap: number) {
    return Math.max(mesher.groundAt(...p).y, gap < 3 ? y + 0.08 : y - 0.55);
  }
  return { strips, free, clear, inHouse, foot, addPost };
}
type Sites = ReturnType<typeof createSites>;

const setbacks = [0.6, 1, 1.5, 2.1, 2.8, 3.8, 5.2];
// Try the spots nearest to the corner of the kerbs first.
const spots = setbacks.flatMap((a) => setbacks.map((b) => [a, b] as const)).sort((a, b) => a[0] + a[1] - b[0] - b[1]);
type Corner = { a: Arm; b: Arm; node: number; p: Point; angle: number; cost: number };

export function plateWidth(name: string) {
  return clamp(0.12 * name.length + 0.22, 0.95, 2.1);
}

function cornersOf(arms: Arm[]): Corner[] {
  const sorted = [...arms].sort((a, b) => a.yaw - b.yaw);
  const top = Math.max(...arms.map((a) => roadRank(a.road)));
  return sorted.flatMap((a, i) => {
    const b = sorted[(i + 1) % sorted.length]!;
    const [from, to] = [streetName(a.road), streetName(b.road)];
    const angle = (delta(b.yaw, a.yaw) + 2 * Math.PI) % (2 * Math.PI);
    if (!from || !to || from === to || angle < 0.45 || angle > 2.75) return [];
    // Best on the right just before the junction, for those who arrive on
    // the main street. The plate of the side street then faces them.
    const ahead = roadRank(b.road) === top && arrives(b);
    return [{ a, b, node: a.node, p: a.road.points[a.index]!, angle, cost: (ahead ? 0 : 2) + Math.abs(angle - Math.PI / 2) }];
  });
}

type Junction = { p: Point; names: Set<string>; corners: Corner[]; large: boolean; rank: number };
// Every place where two streets with different names meet, once.
export function nameJunctions(map: Regensburg) {
  const found: Junction[] = [];
  for (const arms of collectArms(map.city.roads).values()) {
    if (arms.length < 3 || arms.every((a) => a.road.name === arms[0]!.road.name)) continue;
    const corners = cornersOf(arms);
    if (!corners.length) continue;
    const names = new Set(corners.flatMap(({ a, b }) => [a.road.name, b.road.name]));
    // Two busy streets: a name on one corner alone is easily missed.
    const large = [...names].filter((n) => arms.some((a) => a.road.name === n && roadRank(a.road) >= 3)).length > 1;
    found.push({ p: corners[0]!.p, names, corners, large, rank: Math.max(...arms.map((a) => roadRank(a.road))) });
  }
  // Dual carriageways and split junctions meet at several nodes.
  const junctions: Junction[] = [];
  const index = grid<Junction>(30);
  for (const j of found.sort((a, b) => b.names.size - a.names.size || b.rank - a.rank)) {
    const twin = index.near(j.p, 30).find((k) => distance(k.p, j.p) < 30 && [...j.names].every((n) => k.names.has(n)));
    if (twin) {
      twin.corners.push(...j.corners);
      twin.large ||= j.large;
    } else {
      junctions.push(j);
      index.add(j, ...j.p);
    }
  }
  return junctions;
}

function streetNames({ net }: Regensburg, sites: Sites) {
  const placed = grid<{ p: Point; pair: string; junction: Junction }>(30);
  const pairOf = ({ a, b }: Corner) => [a.road.name, b.road.name].sort().join("|");

  function stand(corner: Corner): NamePole | undefined {
    const { a, b, p, angle } = corner;
    const [ha, hb] = [roadWidth(a.road) / 2, roadWidth(b.road) / 2];
    const level = net.height(p, a.road);
    for (const [sa, sb] of spots) {
      const along = (hb + sb + (ha + sa) * Math.cos(angle)) / Math.sin(angle);
      if (along < 0 || along > 26) continue;
      const q = move(p, a.yaw, along, ha + sa);
      if (!sites.free(q, level, 0.5, 0.15)) continue;
      const widths = [plateWidth(a.road.name), plateWidth(b.road.name)] as const;
      const ends = [move(q, a.yaw, widths[0]), move(q, b.yaw, widths[1])];
      const middles = [move(q, a.yaw, widths[0] / 2), move(q, b.yaw, widths[1] / 2)];
      if ([...middles, ...ends].some((e) => sites.inHouse(e, 0.04) || net.paved!(e, a.road)) || !sites.clear([q, ...ends])) continue;
      const y = net.height(q, a.road);
      const near = sites.strips(q, y).filter((n) => n.gap < 9);
      // Between two carriageways of one street there is only a median.
      const between = near.some((m) => near.some((n) => m.s.road.name && m.s.road.name === n.s.road.name && Math.cos(outwards(m) - outwards(n)) < -0.6));
      if (between) continue;
      const foot = sites.foot(q, y, Math.min(...near.map((n) => n.gap)));
      // The more important street is on top.
      const top = roadRank(a.road) >= roadRank(b.road) ? 0 : 1;
      const plates = [a, b].map((arm, k) => ({ name: arm.road.name, yaw: arm.yaw, width: widths[k]!, up: k === top ? 2.74 : 2.34 }));
      return { p: q, y: foot, node: corner.node, plates };
    }
    return;
  }
  return (junction: Junction) => {
    const poles: NamePole[] = [];
    const missing = new Set(junction.names);
    const corners = junction.corners.sort((a, b) => a.cost - b.cost);
    let first: Point | undefined;
    for (let round = 0; round < 2; round++) {
      const fresh = ({ a, b }: Corner) => Number(missing.has(a.road.name)) + Number(missing.has(b.road.name));
      const order = first ? corners.filter((c) => fresh(c) || junction.large) : corners;
      order.sort((a, b) => fresh(b) - fresh(a) || a.cost - b.cost);
      for (const corner of order) {
        const pair = pairOf(corner);
        if (placed.some(corner.p, 45, (o) => o.pair === pair && o.junction !== junction && distance(o.p, corner.p) < 45)) continue;
        const pole = stand(corner);
        if (!pole || (first && distance(first, pole.p) < 10)) continue;
        first ??= pole.p;
        poles.push(pole);
        sites.addPost({ p: pole.p, keep: 2.2 });
        placed.add({ p: pole.p, pair, junction }, ...pole.p);
        for (const plate of pole.plates) missing.delete(plate.name);
        break;
      }
      if (!first || (!missing.size && !junction.large)) break;
    }
    return poles;
  };
}
const outwards = ({ s, right }: { s: Strip; right: number }) => bearing([0, 0], [s.ux, s.uz]) + (right > 0 ? Math.PI / 2 : -Math.PI / 2);

// What helps most to recognise a place comes first.
const order: LandmarkKind[] = ["supermarket", "fuel", "church", "station", "school", "hotel", "public", "health", "culture", "bank", "sport", "food", "shop"];
const major = new Set(order.slice(0, 9));
// Many small firms are mapped as offices. Hardly anybody knows those.
const known = /polizei|feuerwehr|rathaus|amt\b|gericht|bibliothek|bücherei|post\b|ministerium|finanz|zoll|stadt/i;
export const important = (kind: LandmarkKind, name: string) => major.has(kind) && (kind !== "public" || known.test(name));

// Two lines at most, cut at a word. Company forms and brackets say nothing.
export function boardLines(name: string) {
  const text = name
    .replace(/\s*\(.*?\)/g, "")
    .replace(/\s+(e\.\s?V\.?|e\.\s?K\.?|GmbH( & Co\.? ?KG)?|gmbh|AG|KG|OHG|GbR)(?=\s|$)/g, "")
    .replace(/[\s-]+$/, "")
    .trim() || name;
  const words = text.split(/\s+/).filter((w) => w !== "-");
  let best = [text],
    longest = text.length > 13 ? Infinity : 0;
  for (let i = 1; i < words.length; i++) {
    const lines = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const size = Math.max(...lines.map((l) => l.length));
    if (size < longest) [best, longest] = [lines, size];
  }
  return best.map((l) => (l.length > 24 ? l.slice(0, 23).trimEnd() + "…" : l));
}

type Landmark = { kind: LandmarkKind; name: string; p: Point };
function landmarkBoards({ surface, traffic }: Regensburg, sites: Sites) {
  const stopSigns = traffic.signs.filter((s) => (s.stack ?? [s.code]).at(-1) === "224").map((s) => ({ p: mapPoint(s), yaw: ((s.heading ?? 0) * Math.PI) / 180 }));
  const taken = grid<NameBoard>(30);
  const nearby = (p: Point, reach: number) => taken.near(p, reach).filter((b) => distance(b.p, p) < reach);

  // The street that somebody would look for the place from.
  function street(p: Point) {
    let best: { s: Strip; along: number; right: number; gap: number } | undefined,
      score = Infinity;
    const list = new Set<Strip>();
    for (const dx of [0, -32, 32])
      for (const dz of [0, -32, 32])
        for (const s of surface.near(p[0] + dx, p[1] + dz)) list.add(s);
    for (const s of list) {
      const [x, z] = [p[0] - s.x, p[1] - s.z];
      const ahead = x * s.ux + z * s.uz;
      const along = clamp(ahead, 0, s.length);
      const right = z * s.ux - x * s.uz;
      const gap = Math.hypot(right, ahead - along) - s.half;
      const { road } = s;
      if (gap > 45 || gap > score || road.setting === "motorway" || road.bridge || road.tunnel || /_link$/.test(road.kind ?? "")) continue;
      const rated = Math.max(0, gap) + (streetName(road) ? 0 : 12);
      if (rated < score) [best, score] = [{ s, along, right, gap }, rated];
    }
    return best;
  }
  const steps = [0, 2, -2, 4, -4, 7, -7, 10, -10, 14, -14];

  function add({ kind, name, p: at }: Landmark, near = street(at)): NameBoard | undefined {
    if (!near) return;
    const { s, along, right, gap } = near;
    const side = right > 0 ? 1 : -1;
    const yaw = bearing([0, 0], [s.ux, s.uz]);
    // Near the end of a way the street goes on, so stay beside this one.
    const point = (step: number, out: number) => move([s.x, s.z], yaw, clamp(along + step, 0, s.length), side * (s.half + out));
    const height = (p: Point) => surface.height(p, s.road);
    const lines = boardLines(name);
    const longest = Math.max(...lines.map((l) => l.length));
    const base = { kind, name, lines } as const;
    // Read by the traffic on this side of the road.
    const facing = side > 0 ? yaw : yaw + Math.PI;
    const put = (board: NameBoard) => {
      taken.add(board, ...board.p);
      sites.addPost({ p: board.p, keep: 1.5 });
      return board;
    };
    const across = (p: Point, width: number) => [move(p, facing, 0, -width / 2), p, move(p, facing, 0, width / 2)];

    if (kind === "bus") {
      const halt = (p: Point): BusStop | undefined => {
        const ahead = (p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz;
        return ahead < -3 || ahead > s.length + 3 ? undefined : { name, way: s.road.id, segment: s.i, reverse: side < 0, along: clamp(ahead, 0, s.length) };
      };
      const width = clamp(0.085 * name.length + 0.16, 0.7, 1.7);
      const sign = stopSigns.find((q) => distance(q.p, at) < 22 && Math.cos(q.yaw - facing) > 0.7);
      if (sign) {
        if (nearby(sign.p, 1).length) return;
        return put({ ...base, lines: [name], p: sign.p, y: height(sign.p), yaw: sign.yaw, mount: "plate", width, height: 0.26, up: 1.6, stop: halt(sign.p) });
      }
      for (const step of steps)
        for (const out of [0.8, 1.2, 1.7, 2.4, 3.2]) {
          const p = point(step, out);
          const y = height(p);
          // The name plate hangs away from the road.
          if (!sites.free(p, y, 0.6, 0.15) || !sites.clear([p, move(p, facing, 0, width)])) continue;
          if (nearby(p, 3).length) continue;
          return put({ ...base, lines: [name], p, y: sites.foot(p, y, out), yaw: facing, mount: "stop", width, height: 0.26, up: 2.18, stop: halt(p) });
        }
      return;
    }
    if (kind === "supermarket" || kind === "fuel") {
      for (const step of steps)
        for (const out of [3.2, 4, 5, 6.5]) {
          const p = point(step, out);
          const y = height(p);
          const ends = across(p, 1.8);
          if (!ends.every((e) => sites.free(e, y, 1.4, 0.3)) || !sites.clear(ends)) continue;
          return put({ ...base, p, y: sites.foot(p, y, out), yaw: facing, mount: "totem", width: 1.8, height: 2.1, up: 4 });
        }
    }
    const width = 0.72 + clamp(0.115 * longest, 0.5, 1.6);
    const tall = 0.62;
    for (const step of steps) {
      // The first facade on the way from the kerb to the place.
      let wall = Infinity;
      for (let out = 0.2; out < Math.min(6.5, Math.max(gap + 1, 3)); out += 0.3)
        if (sites.inHouse(point(step, out), 0)) {
          for (wall = out; wall > 0.1 && sites.inHouse(point(step, wall - 0.1), 0); ) wall -= 0.1;
          break;
        }
      if (wall > 2.6 + width / 2)
        for (const out of [2.6, 3.2, 4, 5]) {
          const p = point(step, out);
          const y = height(p);
          const ends = across(p, width);
          if (out + width / 2 > wall - 0.2 || !sites.free(p, y, 2.2, 0.1) || !ends.every((e) => sites.free(e, y, 1, 0.1)) || !sites.clear(ends)) continue;
          return put({ ...base, p, y: sites.foot(p, y, out), yaw: facing, mount: "posts", width, height: tall, up: 2.9 });
        }
      if (wall === Infinity || wall < 0.5) continue;
      const room = wall - 0.3;
      if (room >= 1) {
        const w = Math.min(width, room, 1.7);
        const p = point(step, wall - 0.12 - w / 2);
        const y = height(p);
        const ends = across(p, w);
        // The bracket has to end in the wall, also at a slant or a corner.
        if (!sites.inHouse(move(p, facing, 0, w / 2 + 0.4), 0)) continue;
        if (!ends.every((e) => sites.free(e, y, 0.05, 0)) || !sites.clear(ends)) continue;
        return put({ ...base, p, y: y + 0.08, yaw: facing, mount: "bracket", width: w, height: tall, up: 3.1 });
      }
      // No room above the pavement: flat on the facade.
      const p = point(step, wall - 0.12);
      const y = height(p);
      if (!sites.free(p, y, 0.05, 0) || !sites.clear([p])) continue;
      const look = yaw + (side * Math.PI) / 2;
      const flush = [-0.4, 0.4].every((d) => sites.inHouse(move(p, look, 0.5, d * width), 0) && !sites.inHouse(move(p, look, -0.05, d * width), 0));
      if (!flush) continue;
      return put({ ...base, p, y: y + 0.08, yaw: look, mount: "facade", width, height: tall, up: 3.1 });
    }
  }

  const rank = ({ kind, name }: Landmark) => order.indexOf(kind) + (major.has(kind) && !important(kind, name) ? order.length : 0);
  return (items: Landmark[]) => {
    const boards: (NameBoard | undefined)[] = [];
    // Both sides of the road have a stop, but one stop may be mapped twice.
    // One in the middle of the street stands for the stops of both directions.
    for (const stop of items) {
      if (stop.kind !== "bus") continue;
      const near = street(stop.p);
      if (near && Math.abs(near.right) < 1 && near.s.road.profile?.directionSource !== "oneway") {
        const { s, along } = near;
        for (const side of [1, -1]) {
          const p = move([s.x, s.z], bearing([0, 0], [s.ux, s.uz]), along, side * (s.half + 1.5));
          if (!nearby(p, 6).some((b) => b.name === stop.name)) boards.push(add({ ...stop, p }));
        }
      } else if (!nearby(stop.p, 14).some((b) => b.name === stop.name)) boards.push(add(stop, near));
    }
    for (const item of items.filter((i) => i.kind !== "bus").sort((a, b) => rank(a) - rank(b))) {
      const near = street(item.p);
      if (!near) continue;
      // Judge the density where the board would stand, not at the building.
      const { s, along, right } = near;
      const at = move([s.x, s.z], bearing([0, 0], [s.ux, s.uz]), along, Math.sign(right) * (s.half + 2.5));
      const others = nearby(at, 60).filter((b) => b.kind !== "bus");
      if (others.some((b) => b.name === item.name || distance(b.p, at) < (important(item.kind, item.name) && important(b.kind, b.name) ? 16 : 25))) continue;
      boards.push(add(item, near));
    }
    return boards.filter((b) => b !== undefined);
  };
}

// Finding a free spot takes a while, so a tile is planned when it is first
// needed. Signs of neighbouring tiles then keep clear of each other.
export type NamePlan = ReturnType<typeof createNamePlan>;
export function createNamePlan(map: Regensburg, source: SurroundingsSource) {
  const sites = createSites(map, source);
  const atJunction = streetNames(map, sites),
    atLandmarks = landmarkBoards(map, sites);
  type Tile = { junctions: Junction[]; halts: Landmark[]; stops?: NameBoard[]; first: Landmark[]; rest: Landmark[]; main?: NameBoard[]; plan?: { poles: NamePole[]; boards: NameBoard[] } };
  const tiles = new Map<string, Tile>();
  const tile = ([x, z]: Point) => {
    const key = Math.floor(x / tileSize) + ":" + Math.floor(z / tileSize);
    if (!tiles.has(key)) tiles.set(key, { junctions: [], halts: [], first: [], rest: [] });
    return tiles.get(key)!;
  };
  for (const junction of nameJunctions(map)) tile(junction.p).junctions.push(junction);
  for (const [k, name, x, z] of source.landmarks) {
    const kind = landmarkKinds[k - 1];
    if (kind) tile([x, z])[kind === "bus" ? "halts" : important(kind, name) ? "first" : "rest"].push({ kind, name, p: [x, z] });
  }
  const main = (t: Tile) => (t.main ??= atLandmarks(t.first));
  // Bus stops come first and all at once, because the buses need them too.
  for (const t of tiles.values()) t.stops = atLandmarks(t.halts);
  return {
    busStops: [...tiles.values()].flatMap((t) => t.stops!.flatMap((b) => b.stop ?? [])),
    tiles: () => [...tiles.keys()].map((key) => key.split(":").map(Number) as Point),
    /** The junctions and landmarks of a tile. A sign may stand just outside. */
    tile(i: number, j: number) {
      const found = tiles.get(i + ":" + j);
      if (!found) return;
      if (found.plan) return found.plan;
      // Corners leave little choice. Boards can move along their street.
      const poles = found.junctions.flatMap(atJunction);
      // A cafe must not take the place of the church in the next tile.
      for (let a = i - 1; found.rest.length && a <= i + 1; a++)
        for (let b = j - 1; b <= j + 1; b++) {
          const beside = tiles.get(a + ":" + b);
          if (beside) main(beside);
        }
      return (found.plan = { poles, boards: [...found.stops!, ...main(found), ...atLandmarks(found.rest)] });
    },
  };
}
