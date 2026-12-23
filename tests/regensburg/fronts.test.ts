import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import type { Point } from "#core/data/roads.ts";
import { jpegSize } from "../../scripts/import/wms.ts";
import { createBuildingMesher } from "#core/regensburg/buildingMesh.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { edgeKinds, createFronts, facadePath, withFronts, type FrontsSource, type HouseFront, type WallPhotos } from "#core/regensburg/fronts.ts";
import { outlineIndex, type Lod2Source } from "#core/regensburg/lod2.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { linear } from "#core/regensburg/shell.ts";
import { createPropPlan } from "#core/regensburg/streetProps.ts";
import { packLine, unpackLine, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { cityGml, places } from "../fixtures/lod2.ts";
import { cityObjects, readCityBuilding, type CityBuilding } from "../../scripts/import/citygml.ts";
import { measure, selectBuildings } from "../../scripts/import/readLod2.ts";

const json = (path: string) => JSON.parse(readFileSync("public/" + path, "utf8"));
const map = openRegensburg(json("regensburg.json"));
const fronts: FrontsSource = json("fronts.json");
const { buildings }: Lod2Source = json("lod2.json");
const none: FrontsSource = { source: "", photos: [], houses: [], edges: [], boards: [], trees: [] };

// The house of the fixture: 12 by 9 metres, 6 high, with gables.
const [x, z] = places.gabled as unknown as Point;
const city: CityBuilding[] = [];
for await (const xml of cityObjects((async function* () { yield cityGml(); })())) city.push(...[readCityBuilding(xml) ?? []].flat());
const house = selectBuildings(city.flatMap(measure), [], [[-9100, -9000], [-8800, -8900]], 260).buildings.slice(0, 1);
const [i, j] = [Math.floor(x / tileSize), Math.floor(z / tileSize)];
const draw = (look?: HouseFront, photos?: WallPhotos) => createBuildingMesher(map, house, [], createFronts(look && { ...none, houses: [[(x + 6) * 10, (z + 4) * 10, look]] }, photos)).build(i, j);
const tones = (shell: { colors: Uint8Array }) => new Set(Array.from({ length: shell.colors.length / 3 }, (_, k) => shell.colors.slice(k * 3, k * 3 + 3).join()));
const bytes = (hex: number) => linear(hex).map((v) => Math.floor(v * 255 + 0.5)).join();

test("a house takes the colours that were read from its photo", () => {
  const before = tones(draw().walls),
    after = draw({ wall: "3355aa", upper: "aa5533", roof: "224422", storeys: 2 });
  assert.ok(!before.has(bytes(0x3355aa)));
  assert.ok(tones(after.walls).has(bytes(0x3355aa)) && tones(after.walls).has(bytes(0xaa5533)));
  assert.ok(tones(after.roofs).has(bytes(0x224422)));
});

test("a photographed wall shows its picture from end to end, unmirrored", () => {
  // The northern wall. Somebody in front of it has its eastern end on the left.
  const wall = [(x + 12) * 10, z * 10, x * 10, z * 10, 0, 60, 100, 40, 700, 340] as const;
  const plain = draw({}),
    tile = draw({}, { source: "", photos: [], walls: { [`${i}:${j}`]: [[...wall]] } });
  const { positions: p, uvs, normals, index } = tile.photos;
  assert.equal(plain.photos.index.length, 0);
  assert.equal(index.length, 6);
  const low = Math.min(...Array.from({ length: p.length / 3 }, (_, k) => p[k * 3 + 1]!));
  for (let k = 0; k < p.length / 3; k++) {
    const share = (x + 12 - (p[k * 3]! + i * tileSize)) / 12;
    assert.ok(Math.abs(uvs[k * 2]! - (100 + 600 * share)) < 1, String(uvs[k * 2]));
    assert.ok(Math.abs(uvs[k * 2 + 1]! - (340 - ((p[k * 3 + 1]! - low) / 6) * 300)) < 5);
    assert.ok(normals[k * 3 + 2]! < -120);
  }
  // Painted windows of that wall are gone.
  assert.ok(tile.walls.index.length < plain.walls.index.length);
});

test("everything that was read belongs to a real place", () => {
  assert.ok(fronts.houses.length > 200 && fronts.photos.length > 100);
  const outlines = outlineIndex(buildings.map((b) => unpackLine(b[5])));
  for (const [a, b, look] of fronts.houses) {
    assert.equal(outlines.at([a / 10, b / 10]).length > 0, true, `${a} ${b}`);
    for (const c of [look.wall, look.upper, look.base, look.roof, look.trim, look.shop?.fg, look.shop?.bg]) assert.match(c ?? "000000", /^[0-9a-f]{6}$/);
  }
  for (const [kind, height, colour, line] of fronts.edges) assert.ok(edgeKinds[kind] && height > 2 && height <= 40 && /^[0-9a-f]{6}$/.test(colour) && line.length > 3);
});

test("signs, bus shelters and parked cars leave the lanes free", () => {
  const plan = createPropPlan(map, fronts, buildings);
  const mesher = createBuildingMesher(map, [], [], createFronts(fronts));
  const lane = (p: Point, slack: number) => map.surface.near(...p).some((s) => {
    const [a, b] = [(p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz, (p[0] - s.x) * -s.uz + (p[1] - s.z) * s.ux];
    return !s.road.tunnel && a > 0 && a < s.length && Math.abs(b) < s.half - slack;
  });
  const tiles = new Set([...fronts.boards.map((b) => b.at), ...(fronts.props ?? []).map((q) => q.at), ...(fronts.cars ?? []).flatMap(([, line]) => unpackLine(line))].map(([a, b]) => Math.floor(a / tileSize) + ":" + Math.floor(b / tileSize)));
  let cars = 0;
  for (const key of tiles) {
    const [a, b] = key.split(":").map(Number) as [number, number];
    for (const board of mesher.build(a, b).boards) assert.ok(!lane([board.at[0] + a * tileSize, board.at[2] + b * tileSize], 0) || board.ground === undefined, board.text);
    for (const q of plan.props(a, b)) assert.ok(q.kind === "gantry" || q.kind === "canopy" || !lane(q.at, 0), `${q.kind} ${q.at}`);
    for (const c of plan.cars(a, b)) {
      cars++;
      for (const side of [-0.8, 0.8]) assert.ok(!lane([c.p[0] + Math.cos(c.yaw) * side, c.p[1] + Math.sin(c.yaw) * side], 0.1), String(c.p));
    }
  }
  assert.ok(cars > 5, String(cars));
});

test("a fence from a photo replaces the mapped one at the same place only", () => {
  const source: SurroundingsSource = { timestamp: "", buildings: [], trees: [], rows: [], woods: [], landmarks: [], walls: [[0, packLine([[0, 0], [20, 0]])], [1, packLine([[0, 30], [20, 30]])]] };
  const seen: FrontsSource = { ...none, edges: [[2, 12, "8a6a48", packLine([[-2, 1], [30, 1]])]] };
  assert.deepEqual(withFronts(source, seen).walls, [source.walls[1]]);
  assert.equal(withFronts(source), source);
});

test("every photographed wall lies on its picture", { skip: !existsSync("public/facades/index.json") }, () => {
  const { walls, photos }: WallPhotos = json("facades/index.json");
  assert.ok(photos.length > 10 && Object.keys(walls).length > 3);
  for (const [key, list] of Object.entries(walls)) {
    const [a, b] = key.split(":").map(Number) as [number, number];
    const [w, h] = jpegSize(readFileSync("public/" + facadePath(a, b)))!;
    for (const [, , , , y0, y1, u0, v0, u1, v1] of list) assert.ok(y1 > y0 && u0 >= 0 && u1 > u0 && u1 <= w && v0 >= 0 && v1 > v0 && v1 <= h, key);
  }
});
