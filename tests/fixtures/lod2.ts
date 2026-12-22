import type { Point } from "#core/data/roads.ts";
import { toUtm } from "#core/algorithms/roads/utm.ts";

// Made-up survey data in the layout of the Bavarian LoD2 files: a header, one
// city object after the other, named surfaces with three-dimensional rings.
// Positions are given in the trainer's metres and written in UTM.
const ground = 341.37;
const at = ([x, z]: Point, up: number, dx: number, dz: number) => [...toUtm({ lng: 12.13 + (x + dx) / 72945, lat: 49.028 - (z + dz) / 111195 }), up].map((n) => n.toFixed(3)).join(" ");

type Corner = [x: number, z: number, height: number];
const prefixed = { b: "bldg:", g: "gml:", c: "core:" };
const bare = { b: "", g: "", c: "" };

function surface(kind: "Wall" | "Roof" | "Ground", place: (c: Corner) => string, rings: Corner[][], ns: typeof bare, separate: boolean) {
  const ring = (r: Corner[]) => {
    const all = [...r, r[0]!].map(place);
    return `<${ns.g}LinearRing>${separate ? all.map((p) => `<${ns.g}pos>${p}</${ns.g}pos>`).join("") : `<${ns.g}posList srsDimension="3">${all.join(" ")}</${ns.g}posList>`}</${ns.g}LinearRing>`;
  };
  const [outer, ...holes] = rings;
  return `<${ns.b}boundedBy><${ns.b}${kind}Surface ${ns.g}id="s"><${ns.b}lod2MultiSurface><${ns.g}MultiSurface><${ns.g}surfaceMember><${ns.g}Polygon ${ns.g}id="p"><${ns.g}exterior>${ring(outer!)}</${ns.g}exterior>${holes.map((h) => `<${ns.g}interior>${ring(h)}</${ns.g}interior>`).join("")}</${ns.g}Polygon></${ns.g}surfaceMember></${ns.g}MultiSurface></${ns.b}lod2MultiSurface></${ns.b}${kind}Surface></${ns.b}boundedBy>`;
}

type Look = { xml?: "prefixed" | "bare"; separate?: boolean; base?: number };
type Faces = [kind: "Wall" | "Roof" | "Ground", ...rings: Corner[][]][];
const writer =
  (origin: Point, { xml = "prefixed", separate = false, base = ground }: Look = {}) =>
  (faces: Faces) =>
    faces.map(([kind, ...rings]) => surface(kind, ([x, z, h]) => at(origin, base + h, x, z), rings, xml === "bare" ? bare : prefixed, separate)).join("");

// Walls under an outline whose corners carry the height of the eaves. Seen
// from above with the south at the bottom, outlines run clockwise.
const wallsUnder = (ring: Corner[]): Faces =>
  ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    return ["Wall", [[q[0], q[1], 0], [p[0], p[1], 0], p, q]];
  });
const box = (x: number, z: number, w: number, d: number, h: number): Corner[] => [[x, z, h], [x + w, z, h], [x + w, z + d, h], [x, z + d, h]];
const flat = (ring: Corner[]) => ring.map(([x, z]): Corner => [x, z, 0]);

/** 12 by 9 metres, eaves at 6, ridge along x at 10. */
export function gabled(): Faces {
  const [a, b, c, d] = box(0, 0, 12, 9, 6) as [Corner, Corner, Corner, Corner];
  const [w, e]: [Corner, Corner] = [[0, 4.5, 10], [12, 4.5, 10]];
  const under = ([x, z]: Corner): Corner => [x, z, 0];
  return [
    ["Ground", flat([a, b, c, d])],
    ["Wall", [under(b), under(a), a, b]],
    ["Wall", [under(d), under(c), c, d]],
    ["Wall", [under(c), under(b), b, e, c]],
    ["Wall", [under(a), under(d), d, w, a]],
    ["Roof", [b, a, w, e]],
    ["Roof", [d, c, e, w]],
  ];
}
/** 14 by 10 metres, eaves at 7, ridge at 11. */
export function hipped(): Faces {
  const [a, b, c, d] = box(0, 0, 14, 10, 7) as [Corner, Corner, Corner, Corner];
  const [w, e]: [Corner, Corner] = [[5, 5, 11], [9, 5, 11]];
  return [["Ground", flat([a, b, c, d])], ...wallsUnder([a, b, c, d]), ["Roof", [b, a, w, e]], ["Roof", [d, c, e, w]], ["Roof", [c, b, e]], ["Roof", [a, d, w]]];
}
/** A lean-to roof from 3 to 5 metres over 8 by 6. */
export function shed(): Faces {
  const ring: Corner[] = [[0, 0, 3], [8, 0, 3], [8, 6, 5], [0, 6, 5]];
  return [["Ground", flat(ring)], ...wallsUnder(ring), ["Roof", [...ring].reverse()]];
}
/** 30 by 24 metres, 9 high, around a yard of 12 by 8. */
export function yard(): Faces {
  const ring = box(0, 0, 30, 24, 9),
    hole = box(9, 8, 12, 8, 9);
  return [["Ground", flat(ring), flat(hole)], ...wallsUnder(ring), ...wallsUnder([...hole].reverse()), ["Roof", [...ring].reverse(), hole]];
}

type House = { id: string; function: string; roofType: string; height: number; storeys?: number; faces: string; parts?: Omit<House, "id">[] };
function house({ id, faces, parts, ...rest }: House, ns: typeof bare = prefixed): string {
  const facts = (h: Omit<House, "id" | "faces" | "parts">) =>
    `<${ns.b}function>${h.function}</${ns.b}function><${ns.b}roofType>${h.roofType}</${ns.b}roofType><${ns.b}measuredHeight uom="urn:adv:uom:m">${h.height}</${ns.b}measuredHeight>${h.storeys ? `<${ns.b}storeysAboveGround>${h.storeys}</${ns.b}storeysAboveGround>` : ""}`;
  // The solid only points to the surfaces, and the line where the house meets
  // the terrain is no part of it.
  const solid = `<${ns.b}lod2Solid><${ns.g}Solid><${ns.g}exterior><${ns.g}CompositeSurface><${ns.g}surfaceMember xlink:href="#p"/></${ns.g}CompositeSurface></${ns.g}exterior></${ns.g}Solid></${ns.b}lod2Solid><${ns.b}lod2TerrainIntersection><${ns.g}MultiCurve><${ns.g}curveMember><${ns.g}LineString><${ns.g}posList>1 2 3 4 5 6 7 8 9</${ns.g}posList></${ns.g}LineString></${ns.g}curveMember></${ns.g}MultiCurve></${ns.b}lod2TerrainIntersection>`;
  const inner = parts?.map((p, i) => `<${ns.b}consistsOfBuildingPart><${ns.b}BuildingPart ${ns.g}id="${id}_${i}">${facts(p)}${solid}${p.faces}</${ns.b}BuildingPart></${ns.b}consistsOfBuildingPart>`).join("") ?? "";
  return `<${ns.c}cityObjectMember>\n<${ns.b}Building ${ns.g}id="${id}"><gen:stringAttribute name="Gemeindeschluessel"><gen:value>09362000</gen:value></gen:stringAttribute>${parts ? "" : facts(rest)}${parts ? `<${ns.b}function>${rest.function}</${ns.b}function>` : solid}${faces}${inner}</${ns.b}Building>\n</${ns.c}cityObjectMember>\n`;
}

// Free places well away from any road of the map.
export const places = { gabled: [-9000, -9000], hipped: [-8950, -9000], shed: [-9000, -8950], yard: [-8950, -8950], parts: [-9000, -8900] } satisfies Record<string, Point>;
export function cityGml(where: Partial<Record<keyof typeof places, Point>> = places) {
  const objects = [
    where.gabled && house({ id: "DEBY_gabled", function: "31001_1000", roofType: "3100", height: 10, storeys: 2, faces: writer(where.gabled)(gabled()) }),
    // Another program may leave out the prefixes and list single positions.
    where.hipped && house({ id: "DEBY_hipped", function: "31001_3020", roofType: "3200", height: 11, faces: writer(where.hipped, { xml: "bare", separate: true })(hipped()) }, bare),
    where.shed && house({ id: "DEBY_shed", function: "31001_2723", roofType: "2100", height: 5, faces: writer(where.shed)(shed()) }),
    where.yard && house({ id: "DEBY_yard", function: "31001_2050", roofType: "1000", height: 9, faces: writer(where.yard)(yard()) }),
    // The second part stands 1.2 metres higher, with a common wall.
    where.parts &&
      house({
        id: "DEBY_parts",
        function: "31001_1123",
        roofType: "",
        height: 0,
        faces: "",
        parts: [
          { function: "31001_1123", roofType: "3100", height: 10, faces: writer(where.parts)(gabled()) },
          { function: "31001_1123", roofType: "2100", height: 5, faces: writer([where.parts[0] + 12, where.parts[1]], { base: ground + 1.2 })(shed()) },
        ],
      }),
  ].filter(Boolean);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/1.0" xmlns:bldg="http://www.opengis.net/citygml/building/1.0" xmlns:gml="http://www.opengis.net/gml" xmlns:gen="http://www.opengis.net/citygml/generics/1.0" xmlns:xlink="http://www.w3.org/1999/xlink">
<gml:name>LoD2_32_724_5432_2_BY</gml:name><gml:boundedBy><gml:Envelope srsName="urn:adv:crs:ETRS89_UTM32*DE_DHHN2016_NH"><gml:lowerCorner srsDimension="3">724000 5432000 330</gml:lowerCorner><gml:upperCorner srsDimension="3">726000 5434000 400</gml:upperCorner></gml:Envelope></gml:boundedBy>
<!-- <bldg:Building gml:id="comment"> -->
${objects.join("")}</core:CityModel>
`;
}
