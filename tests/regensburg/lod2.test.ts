import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBuildingMesher, signedArea } from "#core/regensburg/buildingMesh.ts";
import { loadSurroundings, openRegensburg } from "#core/regensburg/city.ts";
import { rowEnds } from "#core/regensburg/facade.ts";
import { packModel, unpackModel, withModels, type Lod2Source } from "#core/regensburg/lod2.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import type { Xyz } from "#core/regensburg/shell.ts";
import { buildingKinds, packLine, unpackLine, type PackedBuilding, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Point } from "#core/data/roads.ts";
import { cityObjects, readCityBuilding, type CityBuilding } from "../../scripts/import/citygml.ts";
import { surveyRoute as route } from "../../scripts/import/surveyRoute.ts";
import { kindOf, measure, openWalls, selectBuildings, tilesAlong, type MeasuredPart } from "../../scripts/import/readLod2.ts";
import { cityGml, places } from "../fixtures/lod2.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));

async function* pieces(text: string, size: number) {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}
async function read(text: string, size = 700) {
  const out: CityBuilding[] = [];
  for await (const xml of cityObjects(pieces(text, size))) {
    const b = readCityBuilding(xml);
    if (b) out.push(b);
  }
  return out;
}
const city = await read(cityGml());
const parts = city.flatMap(measure);
const around: Point[] = [[-9100, -9000], [-8800, -8900]];
const { buildings } = selectBuildings(parts, [], around, 260);
const empty: SurroundingsSource = { timestamp: "", buildings: [], trees: [], rows: [], woods: [], walls: [], landmarks: [] };

test("CityGML is read the same however the stream is cut", async () => {
  assert.deepEqual(city.map((b) => [b.id, b.parts.length]), [["DEBY_gabled", 1], ["DEBY_hipped", 1], ["DEBY_shed", 1], ["DEBY_yard", 1], ["DEBY_parts", 2]]);
  assert.deepEqual(await read(cityGml(), 37), city);
  const [gabled] = city[0]!.parts;
  assert.deepEqual({ ...gabled, surfaces: gabled!.surfaces.length }, { function: "31001_1000", roofType: "3100", height: 10, storeys: 2, surfaces: 7 });
  assert.deepEqual(city[1]!.parts[0]!.surfaces.map((s) => s.kind).sort(), ["ground", "roof", "roof", "roof", "roof", "wall", "wall", "wall", "wall"]);
  assert.equal(city[3]!.parts[0]!.surfaces.find((s) => s.kind === "roof")!.rings.length, 2);
  // Parts know what is only stated for the whole building.
  assert.equal(city[4]!.parts[1]!.function, "31001_1123");
});

test("an incomplete file is an error", async () => {
  await assert.rejects(read(cityGml().slice(0, -200)), /incomplete/);
});

test("solids without named surfaces are told apart by their direction", () => {
  const ring = (p: string) => `<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${p}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`;
  const b = readCityBuilding(`<bldg:Building gml:id="x"><bldg:lod2Solid>${ring("0 0 0 0 5 0 5 5 0 5 0 0 0 0 0")}${ring("0 0 3 5 0 3 5 5 3 0 5 3 0 0 3")}${ring("0 0 0 5 0 0 5 0 3 0 0 3 0 0 0")}</bldg:lod2Solid></bldg:Building>`);
  assert.deepEqual(b!.parts[0]!.surfaces.map((s) => s.kind), ["ground", "roof", "wall"]);
});

test("measured corners land where they were surveyed", () => {
  const [gabled] = parts;
  assert.ok(Math.abs(Math.abs(signedArea(gabled!.outline)) - 108) < 0.1);
  const expected = [[0, 0], [12, 0], [12, 9], [0, 9]].map(([x, z]) => [places.gabled[0]! + x!, places.gabled[1]! + z!]);
  for (const e of expected) assert.ok(gabled!.outline.some((p) => Math.hypot(p[0] - e[0]!, p[1] - e[1]!) < 0.01));
  assert.ok(Math.abs(Math.max(...gabled!.roofs.flat().map((p) => p[1])) - 10) < 0.001);
  // Parts keep their own ground and share one reference.
  const [main, annexe] = parts.slice(4);
  assert.ok(Math.abs(annexe!.lift - 1.2) < 0.001 && main!.lift === 0);
  assert.deepEqual(annexe!.middle, main!.middle);
});

test("the tiles along the drive are those of the survey office", () => {
  assert.deepEqual(tilesAlong(route, 0), ["726_5432", "724_5432", "724_5430", "724_5428", "724_5426", "722_5428", "722_5426", "722_5424"]);
  // Two more lie within reach of the road.
  assert.equal(tilesAlong(route, 260).length, 10);
});

test("packing keeps every corner to the decimetre", () => {
  for (const m of parts) {
    const back = unpackModel(packModel(m));
    assert.deepEqual([back.walls.length, back.roofs.length], [m.walls.length, m.roofs.length]);
    m.roofs.forEach((face, i) => face.forEach((p, k) => assert.ok(back.roofs[i]![k]!.every((v, n) => Math.abs(v - p[n]!) < 0.051))));
  }
  // A few numbers a corner, so that the whole drive stays small.
  assert.ok(JSON.stringify(buildings[0]).length < 420, String(JSON.stringify(buildings[0]).length));
});

test("a hole in a roof becomes one ring of the right size", () => {
  const [roof] = parts[3]!.roofs;
  assert.equal(roof!.length, 10);
  assert.ok(Math.abs(Math.abs(signedArea(roof!.map((p): Point => [p[0], p[2]]))) - (30 * 24 - 12 * 8)) < 0.2);
});

test("uses follow the official codes", () => {
  assert.equal(kindOf("31001_1000", 110), "house");
  assert.equal(kindOf("31001_1010", 600), "flats");
  assert.equal(kindOf("31001_2463", 30), "shed");
  assert.equal(kindOf("31001_2050", 500), "shop");
  assert.equal(kindOf("31001_2111", 5000), "industry");
  assert.equal(kindOf("31001_3041", 700), "church");
  assert.equal(kindOf("31001_3021", 900), "public");
  assert.equal(kindOf("51002_1001", 60), "tower");
  assert.equal(kindOf("31001_9998", 120), "house");
  // One code covers every place of work, so size and height decide.
  assert.deepEqual([[25, 2.6], [200, 7], [1500, 6], [900, 14]].map(([size, height]) => kindOf("31001_2000", size!, height)), ["shed", "industry", "industry", "shop"]);
  // Carports, noise barriers and bridges are no houses.
  assert.deepEqual(["51009_1610", "51009_1700", "53001_1800"].map((code) => kindOf(code, 110)), ["shed", "wall", undefined]);
});

test("a carport stands open on posts under its measured roof", () => {
  const outline: Point[] = [[0, 0], [0, 5], [6, 5], [6, 0]];
  const up = ([x, z]: Point, h: number): Xyz => [x, h, z];
  const walls = outline.map((p, i) => [up(p, 0), up(outline[(i + 1) % 4]!, 0), up(outline[(i + 1) % 4]!, 2.5), up(p, 2.5)]);
  const open = openWalls({ outline, walls, roofs: [outline.map((p) => up(p, 2.5))] });
  const [band, posts] = [open.slice(0, 4), open.slice(4)];
  for (const w of band) assert.ok(Math.min(...w.map((p) => p[1])) > 2);
  assert.equal(posts.length, 16);
  for (const [x, , z] of posts.flat()) assert.ok(x > 0 && x < 6 && z > 0 && z < 5);
});

const square = (x: number, z: number, w: number, d: number) => packLine([[x, z], [x + w, z], [x + w, z + d], [x, z + d]]);
const kind = (k: (typeof buildingKinds)[number]) => buildingKinds.indexOf(k) + 1;

test("a measured building takes over what OpenStreetMap knows and replaces its outline", () => {
  const [x, z] = places.gabled;
  const shop: PackedBuilding = [kind("shop"), 3, 0, 0, "e8cf72", square(x! + 0.4, z! - 0.3, 12, 9)];
  const beside: PackedBuilding = [kind("shed"), 1, 0, 0, "", square(x! + 14, z! + 1, 5, 5)];
  const { buildings: chosen, matched } = selectBuildings(parts, [shop, beside], around, 260);
  assert.equal(matched, 1);
  assert.equal(buildingKinds[chosen[0]![0] - 1], "shop");
  assert.deepEqual([chosen[0]![1], chosen[0]![4]], [2, "e8cf72"]);
  const joined = withModels({ ...empty, buildings: [shop, beside] }, { source: "", timestamp: "", buildings: chosen });
  assert.ok(!joined.buildings.includes(shop) && joined.buildings.includes(beside));
  assert.equal(joined.buildings.length, 1 + chosen.length);
});

test("only buildings near the road are kept, and the whole of those that begin there", () => {
  const line: Point[] = [[-9000, -9100], [-9000, -9010]];
  const near = selectBuildings(parts, [], line, 40).buildings;
  assert.equal(near.length, 1);
  // One mapped outline covers a near and a far building.
  const long: PackedBuilding = [kind("flats"), 0, 0, 0, "", square(-9001, -9001, 70, 14)];
  assert.equal(selectBuildings(parts, [long], line, 40).buildings.length, 2);
});

test("the page works with and without the file", async () => {
  const answer = (lod2: unknown) => (async (name: string) => (String(name).startsWith("lod2") ? (lod2 ? new Response(JSON.stringify(lod2)) : new Response("<!doctype html>")) : new Response(JSON.stringify(empty)))) as unknown as typeof fetch;
  assert.equal((await loadSurroundings(answer(undefined)))!.buildings.length, 0);
  const loaded = await loadSurroundings(answer({ source: "Survey", timestamp: "", buildings } satisfies Lod2Source));
  assert.equal(loaded!.buildings.length, buildings.length);
});

// The mesh.
type Triangle = { corners: Xyz[]; normal: Xyz; uv: Point[] };
function draw(source: PackedBuilding[]) {
  const mesher = createBuildingMesher(map, source);
  const out = { walls: [] as Triangle[], roofs: [] as Triangle[], drawn: 0, clipped: 0, dropped: 0 };
  for (const k of mesher.keys) {
    const [i, j] = k.split(":").map(Number) as [number, number];
    const tile = mesher.build(i, j);
    for (const n of ["drawn", "clipped", "dropped"] as const) out[n] += tile[n];
    for (const n of ["walls", "roofs"] as const) {
      const { positions: p, normals, uvs, index } = tile[n];
      for (let t = 0; t < index.length; t += 3) {
        const c = [0, 1, 2].map((v) => index[t + v]!);
        out[n].push({
          corners: c.map((v): Xyz => [p[v * 3]! + i * tileSize, p[v * 3 + 1]!, p[v * 3 + 2]! + j * tileSize]),
          normal: [0, 1, 2].map((v) => normals[c[0]! * 3 + v]! / 127) as unknown as Xyz,
          uv: c.map((v): Point => [uvs[v * 2]!, uvs[v * 2 + 1]!]),
        });
      }
    }
  }
  return out;
}
const area = ({ corners: [a, b, c] }: Triangle) => {
  const [u, v] = [b!, c!].map((p) => p.map((n, k) => n - a![k]!)) as [number[], number[]];
  return [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
};
const mesh = draw(buildings);

test("measured houses are drawn finite and wound towards their normals", () => {
  assert.equal(mesh.drawn, buildings.length);
  for (const t of [...mesh.walls, ...mesh.roofs]) {
    assert.ok(t.corners.flat().every(Number.isFinite) && t.uv.flat().every(Number.isFinite));
    assert.ok(area(t).reduce((s, n, k) => s + n * t.normal[k]!, 0) > -0.01);
  }
});

test("walls have their measured size and face outwards", () => {
  const one = draw([buildings[0]!]);
  const { y } = map.mesher.groundAt(places.gabled[0]! + 6, places.gabled[1]! + 4.5);
  // Only the main walls: 12 by 6 metres twice, 9 by 6 with a gable of 4 twice.
  const [x0, x1, z0, z1] = [places.gabled[0]!, places.gabled[0]! + 12, places.gabled[1]!, places.gabled[1]! + 9];
  const on = (v: number, to: number) => Math.abs(v - to) < 0.03;
  const main = one.walls.filter((t) => !t.normal[1] && (["0", "2"] as const).some((axis) => (axis === "0" ? [x0, x1] : [z0, z1]).some((side) => t.corners.every((c) => on(c[Number(axis) as 0 | 2], side)))));
  let above = 0;
  for (const t of main) {
    const [cx, cz] = [0, 2].map((k) => t.corners.reduce((s, c) => s + c[k]!, 0) / 3) as [number, number];
    assert.ok((cx - (x0 + 6)) * t.normal[0] + (cz - (z0 + 4.5)) * t.normal[2] > 0);
    above += Math.hypot(...(area(t) as [number, number, number])) / 2;
  }
  const foundation = 42 * (Math.min(...main.flatMap((t) => t.corners.map((c) => c[1]))) - (y + 0.1));
  assert.ok(Math.abs(above + foundation - (2 * 72 + 2 * (54 + 18))) < 6, String(above + foundation));
  const top = Math.max(...one.roofs.flatMap((t) => t.corners.map((c) => c[1])));
  assert.ok(Math.abs(top - y - 10.1) < 0.5, String(top - y));
});

test("roof planes keep their slope and cover the house with a small overhang", () => {
  const one = draw([buildings[0]!]);
  const plan = one.roofs.reduce((s, t) => s + Math.abs(area(t)[1]!) / 2, 0);
  assert.ok(plan > 12 * 9 && plan < 13 * 10.4, String(plan));
  for (const t of one.roofs) if (Math.abs(area(t)[1]!) > 8) assert.ok(Math.abs(Math.hypot(t.normal[0], t.normal[2]) / t.normal[1] - 4 / 4.5) < 0.03);
});

test("a yard stays open", () => {
  const one = draw([buildings[3]!]);
  const [x, z] = [places.yard[0]! + 15, places.yard[1]! + 12];
  const covers = one.walls.filter((t) => t.normal[1] > 0.9).some(({ corners: [a, b, c] }) => {
    const side = (p: Xyz, q: Xyz) => (q[0] - p[0]) * (z - p[2]) - (q[2] - p[2]) * (x - p[0]);
    const s = [side(a!, b!), side(b!, c!), side(c!, a!)];
    return s.every((v) => v > 1e-6) || s.every((v) => v < -1e-6);
  });
  assert.ok(!covers);
});

test("windows are never cut by a gable nor stretched", () => {
  const styles = ["old", "grand", "shutter", "louvre", "modern", "flats", "band", "office"] as const;
  // Several positions, because each house rolls its own look.
  for (let n = 0; n < 12; n++) {
    const moved: MeasuredPart[] = parts.slice(0, 1).map((m) => ({ ...m, outline: m.outline.map(([x, z]) => [x + n * 40, z]), walls: m.walls.map((w) => w.map(([x, y, z]): Xyz => [x + n * 40, y, z])), roofs: m.roofs.map((w) => w.map(([x, y, z]): Xyz => [x + n * 40, y, z])) }));
    const one = draw(selectBuildings(moved, [], around, 900).buildings);
    for (const t of one.walls) {
      const row = styles.find((r) => t.uv.every(([, v]) => v <= rowEnds[r][0] + 1e-6 && v >= rowEnds[r][1] - 1e-6));
      if (!row || t.normal[1]) continue;
      const [high, tall] = [t.corners.map((c) => c[1]), t.uv.map((u) => u[1])];
      const share = (Math.max(...tall) - Math.min(...tall)) / (rowEnds[row][0] - rowEnds[row][1]);
      if (share < 0.05) continue;
      const storey = (Math.max(...high) - Math.min(...high)) / share;
      // Windows of dormers are small ones.
      assert.ok(storey > 1.9 && storey < 4.6, row + " " + storey);
      const [along, across] = [Math.max(...t.corners.map((c) => Math.hypot(c[0] - t.corners[0]![0], c[2] - t.corners[0]![2]))), Math.max(...t.uv.map((u) => u[0])) - Math.min(...t.uv.map((u) => u[0]))];
      if (across > 0.01 && along > 0.5 && share > 0.9) assert.ok(along / across / 8 > 1.6 && along / across / 8 < 5.2, row + " " + along / across / 8);
    }
  }
});

test("a wall may touch the asphalt, but a house on a lane is cut or left out", () => {
  // A straight residential street with nothing else around.
  const road = map.city.roads.find((r) => r.kind === "residential" && !r.tunnel && !r.refuges && r.points.some((p, i) => i && Math.hypot(p[0] - r.points[i - 1]![0], p[1] - r.points[i - 1]![1]) > 70))!;
  const i = road.points.findIndex((p, k) => k && Math.hypot(p[0] - road.points[k - 1]![0], p[1] - road.points[k - 1]![1]) > 70);
  const strip = map.surface.strips(road).find((s) => s.i === i - 1)!;
  const m: Point = [strip.x + strip.ux * strip.length * 0.5, strip.z + strip.uz * strip.length * 0.5];
  const build = (gap: number, deep: number) => {
    const at = (u: number, v: number): Point => [m[0] + strip.ux * u - strip.uz * v, m[1] + strip.uz * u + strip.ux * v];
    const from = strip.half + gap;
    const ring = [at(-6, from), at(6, from), at(6, from + deep), at(-6, from + deep)];
    const up = (p: Point, h: number): Xyz => [p[0], h, p[1]];
    const walls = ring.map((p, k) => [up(ring[(k + 1) % 4]!, 0), up(p, 0), up(p, 6), up(ring[(k + 1) % 4]!, 6)]);
    return draw([[kind("house"), 0, 60, 1, "", packLine(ring), packModel({ walls, roofs: [ring.map((p) => up(p, 6))] })]]);
  };
  const intrusion = (t: ReturnType<typeof draw>) =>
    Math.max(
      -Infinity,
      ...t.walls.filter((w) => !w.normal[1]).flatMap((w) => w.corners.map(([x, , z]) => {
        const along = (x - strip.x) * strip.ux + (z - strip.z) * strip.uz;
        return along < 0 || along > strip.length ? -Infinity : strip.half - Math.abs((x - strip.x) * -strip.uz + (z - strip.z) * strip.ux);
      })),
    );
  const touching = build(-0.3, 10);
  assert.deepEqual([touching.drawn, touching.clipped], [1, 0]);
  const standing = build(-2, 10);
  assert.deepEqual([standing.drawn, standing.clipped], [1, 1]);
  assert.ok(intrusion(standing) < 0.45, String(intrusion(standing)));
  assert.ok(standing.walls.length > 20);
  assert.equal(build(-4, 5).dropped, 1);
});

test("most measured houses know the colour of their roof", () => {
  const { buildings } = JSON.parse(readFileSync("public/lod2.json", "utf8")) as Lod2Source;
  // Every `npm run data:lod2` drops the colours. Run `npm run data:aerial -- roofs` after it.
  const coloured = buildings.filter((b) => b[6]?.[0]).length;
  assert.ok(coloured > buildings.length * 0.8, `${coloured} of ${buildings.length}`);
});
