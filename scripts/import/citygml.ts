// Reads building models out of CityGML 1.0 or 2.0, as the German survey
// offices publish them. Only what the trainer draws is kept.

export type Position = [east: number, north: number, up: number];
export type SurfaceKind = "wall" | "roof" | "ground";
export type CitySurface = { kind: SurfaceKind; rings: Position[][] }; // The outer ring first, then the holes.
export type CityPart = { function: string; roofType: string; height: number; storeys: number; surfaces: CitySurface[] };
export type CityBuilding = { id: string; parts: CityPart[] };

// The files are far too large for a string, so they are cut after every city
// object while they are read.
export async function* cityObjects(chunks: AsyncIterable<string>) {
  const end = /<\/(?:[\w.-]+:)?(cityObjectMember|featureMember|CityModel)\s*>/g;
  let rest = "",
    finished = false;
  for await (const chunk of chunks) {
    // The closing tag may be split between two chunks.
    end.lastIndex = Math.max(0, rest.length - 80);
    rest += chunk;
    let start = 0;
    for (let m = end.exec(rest); m; m = end.exec(rest)) {
      if (m[1] === "CityModel") finished = true;
      else yield rest.slice(start, end.lastIndex);
      start = end.lastIndex;
    }
    rest = rest.slice(start);
  }
  if (!finished) throw Error("The file ends before </CityModel>, so it is incomplete");
}

const surfaceKinds: Record<string, SurfaceKind> = { WallSurface: "wall", RoofSurface: "roof", GroundSurface: "ground" };
// Balconies and the like, virtual openings, and rooms.
const ignored = new Set(["BuildingInstallation", "IntBuildingInstallation", "ClosureSurface", "OuterCeilingSurface", "OuterFloorSurface", "Room", "Opening", "Door", "Window"]);
const tag = /<(\/?)(?:[\w.-]+:)?([\w.-]+)((?:\s[^>]*?)?)(\/?)>([^<]*)/g;

export function readCityBuilding(xml: string): CityBuilding | undefined {
  type Open = CityPart & { loose: Position[][][] };
  const blank = (): Open => ({ function: "", roofType: "", height: 0, storeys: 0, surfaces: [], loose: [] });
  const open: Open[] = [],
    done: Open[] = [];
  let id = "",
    skip = 0,
    kind: SurfaceKind | undefined,
    rings: Position[][] | undefined,
    ring: number[] | undefined,
    hole = false;
  for (const [, closing, name, attributes, empty, text] of xml.replace(/<!--[\s\S]*?-->/g, "").matchAll(tag) as Iterable<string[]>) {
    if (empty) continue;
    const start = !closing;
    if (ignored.has(name!)) skip += start ? 1 : -1;
    if (name === "Building" || name === "BuildingPart") {
      if (start) {
        // Parts take over what only the whole building states.
        open.push({ ...blank(), function: open.at(-1)?.function ?? "", roofType: open.at(-1)?.roofType ?? "" });
        if (name === "Building") id ||= /\bid\s*=\s*["']([^"']*)/.exec(attributes!)?.[1] ?? "";
      } else done.push(open.pop()!);
      continue;
    }
    const part = open.at(-1);
    if (!part || skip) continue;
    if (name! in surfaceKinds) kind = start ? surfaceKinds[name!] : undefined;
    else if (name === "Polygon" || name === "Triangle" || name === "Rectangle") {
      if (!start && rings?.length) {
        if (kind) part.surfaces.push({ kind, rings });
        else part.loose.push(rings);
      }
      rings = start ? [] : undefined;
    } else if (name === "interior") hole = start;
    else if (name === "LinearRing" && rings) {
      if (start) ring = [];
      else if (ring) {
        const points = corners(ring);
        if (points.length > 2) hole ? rings.push(points) : rings.unshift(points);
        ring = undefined;
      }
    } else if ((name === "posList" || name === "pos") && start && ring) for (const n of text!.trim().split(/\s+/)) ring.push(Number(n));
    else if (start && text!.trim()) {
      const value = text!.trim();
      if (name === "function") part.function ||= value;
      if (name === "roofType") part.roofType = value;
      if (name === "measuredHeight") part.height = Number(value) || 0;
      if (name === "storeysAboveGround") part.storeys = Number(value) || 0;
    }
  }
  const parts = done.flatMap(({ loose, ...part }) => {
    // Solids without named surfaces are told apart by their direction.
    if (!part.surfaces.length) part.surfaces = loose.map((r) => ({ kind: facing(r[0]!), rings: r }));
    return part.surfaces.length ? [part] : [];
  });
  return id && parts.length ? { id, parts } : undefined;
}

// Three numbers a point. The last point repeats the first one.
function corners(values: number[]) {
  const out: Position[] = [];
  if (values.length % 3 || !values.every(Number.isFinite)) return out;
  for (let i = 0; i < values.length; i += 3) out.push([values[i]!, values[i + 1]!, values[i + 2]!]);
  const [a, b] = [out[0], out.at(-1)];
  if (a && b && a !== b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.001) out.pop();
  return out;
}

function facing(ring: Position[]): SurfaceKind {
  let [x, y, z] = [0, 0, 0];
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!;
    x += (a[1] - b[1]) * (a[2] + b[2] - 2 * ring[0]![2]);
    y += (a[2] - b[2]) * (a[0] + b[0] - 2 * ring[0]![0]);
    z += (a[0] - b[0]) * (a[1] + b[1] - 2 * ring[0]![1]);
  });
  const up = z / (Math.hypot(x, y, z) || 1);
  return up > 0.05 ? "roof" : up < -0.95 ? "ground" : "wall";
}
