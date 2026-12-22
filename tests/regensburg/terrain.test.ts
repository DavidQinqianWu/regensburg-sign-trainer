import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Point, Road } from "#core/data/roads.ts";
import { loadRegensburg, openRegensburg } from "#core/regensburg/city.ts";
import { solveElevation } from "#core/regensburg/elevation.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { alongCount, roadLength, surveyedHeights, surveyedRoad } from "#core/regensburg/survey.ts";
import { groundHeight, packRelief, reliefShare, reliefStep, unpackRelief, waterLevel, type PackedRelief } from "#core/regensburg/terrain.ts";
import { readRaster } from "../../scripts/import/geotiff.ts";
import { openTerrain, packBits, packUnits, unpackUnits } from "../../scripts/import/readTerrain.ts";

const read = (name: string) => JSON.parse(readFileSync("public/" + name, "utf8"));
const file = read("regensburg.json");
const relief: PackedRelief = read("relief.json");
const map = openRegensburg(structuredClone(file), relief);
const plain = openRegensburg(file);
const close = (a: number, b: number, by: number, what?: string) => assert.ok(Math.abs(a - b) <= by, `${what ?? ""} ${a} is not ${b}`);

// Single pixels of the survey's DGM1, in metres above sea level.
const street: [number, number, number][] = [
  [-2412.85, 1715.56, 339.24], [-3200, 2070, 345.79], [-3465, 2635, 364.25], [-4372, 3711, 421.03], [-4649, 5312, 430.35],
  [-4845, 6134, 440.14], [-5395, 7189, 383.7], [-6302, 8302, 400.37], [-6184, 9296, 384.98], [-6045, 9820, 363.69],
];
const nodes: [number, number, number][] = [
  [300, 300, 340.04], [500, 700, 413.03], [700, 900, 374.57], [900, 500, 333.61], [600, 1200, 366.99], [250, 1000, 397.04], [450, 200, 409.82], [620, 1000, 380.41],
];

test("the streets to Bad Abbach lie at their surveyed height", () => {
  for (const [x, z, y] of street) {
    const road = map.net.nearest([x, z]).way!;
    close(map.net.height([x, z], road) + 330, y, 0.15, road.name);
    close(map.surface.ground([x, z]) + 330, y, 0.15, "ground at " + road.name);
  }
});

test("samples of the grid agree with the survey", () => {
  const { terrain } = map;
  for (const [i, j, y] of nodes) close(terrain.heights[j * terrain.columns + i]! + 330, y, 0.15, `node ${i} ${j}`);
});

test("rivers keep their own level on both sides of a weir", () => {
  const levels: [Point, number][] = [[[-2385, 510], -1.7], [[-5471, -178], 2.5], [[-3152, 561], -0.9], [[-8000, 9150], 3.4], [[-7582, 10148], 8.1]];
  for (const [p, y] of levels) close(waterLevel(map.terrain, p) ?? NaN, y, 0.3, String(p));
  // A level yard beside a motorway bridge is no water.
  assert.equal(waterLevel(map.terrain, [927, 3439]), undefined);
});

test("the detailed ground has no step at the border of a tile", () => {
  const has = new Set(relief.tiles.map(String));
  const known = (i: number, j: number) => has.has(i + "," + j);
  let shared = 0,
    steepest = 0;
  for (const [i, j] of relief.tiles)
    for (let s = 0; s <= tileSize; s += 2.5)
      for (const [a, b, u, v] of [[i - 1, j, 0, s], [i + 1, j, tileSize, s], [i, j - 1, s, 0], [i, j + 1, s, tileSize]] as const) {
        const [x, z] = [i * tileSize + u, j * tileSize + v];
        const [dx, dz] = [(a - i) * 1e-4, (b - j) * 1e-4];
        close(map.surface.ground([x + dx, z + dz]), map.surface.ground([x - dx, z - dz]), 0.01, `tile ${i} ${j}`);
        if (known(a, b)) shared++;
        else close(map.surface.ground([x, z]), groundHeight(plain.terrain, [x, z]), 0.001, `tile ${i} ${j}`);
        steepest = Math.max(steepest, Math.abs(map.surface.ground([x, z]) - groundHeight(plain.terrain, [x, z])));
      }
  assert.ok(shared > 10000 && steepest > 1);
  assert.equal(reliefShare(known, [1e6, 1e6]), 0);
});

test("no ground covers a carriageway along the way to Bad Abbach", () => {
  let checked = 0;
  for (const [i, j] of relief.tiles.filter((_, k) => k % 3 === 0)) {
    const { ground, layers } = map.mesher.build(i, j);
    const { positions: p, index } = ground;
    const cells = new Map<number, number[]>();
    const cell = (x: number, z: number) => Math.floor((x - i * tileSize) / reliefStep) * 100 + Math.floor((z - j * tileSize) / reliefStep);
    for (let k = 0; k < index.length; k += 3) {
      const t = [index[k]! * 3, index[k + 1]! * 3, index[k + 2]! * 3];
      const key = cell((p[t[0]!]! + p[t[1]!]! + p[t[2]!]!) / 3, (p[t[0]! + 2]! + p[t[1]! + 2]! + p[t[2]! + 2]!) / 3);
      cells.set(key, [...(cells.get(key) ?? []), ...t]);
    }
    const road = [...layers.asphalt, ...layers.shared];
    for (let k = 0; k < road.length; k += 9)
      for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.96, 0.02, 0.02], [0.02, 0.96, 0.02], [0.02, 0.02, 0.96]]) {
        const [x, y, z] = [0, 1, 2].map((o) => road[k + o]! * w[0]! + road[k + 3 + o]! * w[1]! + road[k + 6 + o]! * w[2]!) as [number, number, number];
        const near = cells.get(cell(x, z)) ?? [];
        checked++;
        for (let q = 0; q < near.length; q += 3) {
          const [a, b, c] = [near[q]!, near[q + 1]!, near[q + 2]!];
          const det = (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!) - (p[c]! - p[a]!) * (p[b + 2]! - p[a + 2]!);
          if (Math.abs(det) < 1e-9) continue;
          const u = ((x - p[a]!) * (p[c + 2]! - p[a + 2]!) - (p[c]! - p[a]!) * (z - p[a + 2]!)) / det,
            v = ((p[b]! - p[a]!) * (z - p[a + 2]!) - (x - p[a]!) * (p[b + 2]! - p[a + 2]!)) / det;
          if (u < 0 || v < 0 || u + v > 1) continue;
          const over = p[a + 1]! * (1 - u - v) + p[b + 1]! * u + p[c + 1]! * v - y;
          // Ground far above belongs to a bridge or a portal.
          assert.ok(over < 0.1 || over > 3, `${over} m at ${x} ${z}`);
        }
      }
  }
  assert.ok(checked > 80000);
});

const line = (id: number, points: Point[], nodeIds: number[], more: Partial<Road> = {}) => ({ id, points, nodeIds, lanes: 2, forward: 1, ...more }) as Road;

test("a street runs level onto a deck although the ground falls away before it", () => {
  const roads = [
    line(1, [[0, 0], [100, 0]], [1, 2]),
    line(2, [[100, 0], [150, 0]], [2, 3], { bridge: true }),
    line(3, [[150, 0], [250, 0]], [3, 4]),
  ];
  // The map has the bridge 12 m too short on the western side.
  const scan = ([x]: number[]) => (x! > 88 && x! < 150 ? -7 : 0);
  const { profiles } = solveElevation(roads, scan, () => undefined, (road, at) => (road.bridge ? undefined : scan([road.points[0]![0] + at, 0])));
  for (const y of profiles.flat(2)) close(y, 0, 0.35, "deck");
});

test("the survey is used only for ways that still have the same shape", () => {
  const road = line(5, [[0, 0], [30, 0], [30, 22]], [1, 2, 3]);
  const n = alongCount(roadLength(road));
  const survey = openTerrain({ source: "", timestamp: "", columns: 3, rows: 2, heights: packUnits([1, NaN, 3, 4, 5, 6], 10), still: packBits(Uint8Array.from([0, 1, 0, 0, 1, 1])), roads: { ids: [5], counts: [n], heights: packUnits(Array.from({ length: n }, (_, k) => k), 100) } });
  close(surveyedRoad(survey, road)!(26)!, (n - 1) / 2, 1e-6);
  assert.equal(surveyedRoad(survey, line(5, [[0, 0], [90, 0]], [1, 2])), undefined);
  assert.equal(surveyedRoad(survey, line(6, road.points, road.nodeIds!)), undefined);
  assert.deepEqual([...survey.still], [0, 1, 0, 0, 1, 1]);
  // The hole keeps the old height, moved towards the new ones around it.
  const [, hole] = surveyedHeights(survey, [[332, 333, 334], [335, 336, 337]]);
  close(hole!, 3 - 0.9, 1e-5);
});

test("packed heights survive the way into the file and back", () => {
  const values = [12.34, -3.21, NaN, 180.5, 0];
  const back = unpackUnits(packUnits(values, 100), 100);
  values.forEach((v, i) => (Number.isNaN(v) ? assert.ok(Number.isNaN(back[i]!)) : close(back[i]!, v, 0.0051)));
  const at = ([x, z]: Point) => x / 200 - z / 300;
  const tiles = unpackRelief(packRelief("", "", [[-1, 2], [3, 4]], at));
  assert.equal(tiles.size, 2);
  const [first] = tiles.values();
  close(first!.at(-1)!, at([0, 3 * tileSize]), 0.026);
});

test("the map opens without the detailed ground", async () => {
  const answer = (relief?: PackedRelief) => (async (name: string) => new Response(name === "relief.json" ? relief && JSON.stringify(relief) : JSON.stringify(file), { status: name === "relief.json" && !relief ? 404 : 200 })) as typeof fetch;
  assert.equal((await loadRegensburg(answer())).terrain.relief, undefined);
  assert.equal((await loadRegensburg(answer(relief))).terrain.relief!.size, relief.tiles.length);
});

// Literal codes only, but with the growing code length of a real encoder.
function lzw(bytes: Uint8Array) {
  let bits = "",
    size = 9,
    next = 258;
  const put = (code: number) => (bits += code.toString(2).padStart(size, "0"));
  put(256);
  for (const [i, b] of bytes.entries()) {
    put(b);
    if (i && ++next === (1 << size) - 1) size++;
    if (next === 4094) {
      put(256);
      [size, next] = [9, 257];
    }
  }
  put(257);
  return Buffer.from(bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}

test("height rasters are read from packed and plain TIFF files", () => {
  const [width, height] = [40, 30];
  const heights = Float32Array.from({ length: width * height }, (_, k) => 330 + Math.sin(k) * 7);
  for (const compression of [1, 5]) {
    const plainBytes = new Uint8Array(heights.buffer);
    const strips = [plainBytes.subarray(0, width * 80), plainBytes.subarray(width * 80)].map((s) => (compression === 5 ? lzw(s) : Buffer.from(s)));
    const doubles = Buffer.alloc(72);
    [1, 1, 0, 0, 0, 0, 724000, 5431000, 0].forEach((v, k) => doubles.writeDoubleLE(v, k * 8));
    const after = 8 + 72;
    const starts = [after + 16, after + 16 + strips[0]!.length];
    const lists = Buffer.alloc(16);
    [...starts, ...strips.map((s) => s.length)].forEach((v, k) => lists.writeUInt32LE(v, k * 4));
    const tags = [[256, 4, 1, width], [257, 4, 1, height], [258, 3, 1, 32], [259, 3, 1, compression], [273, 4, 2, after], [279, 4, 2, after + 8], [339, 3, 1, 3], [33550, 12, 3, 8], [33922, 12, 6, 32]];
    const directory = Buffer.alloc(2 + tags.length * 12);
    directory.writeUInt16LE(tags.length, 0);
    tags.forEach(([tag, type, count, value], k) => {
      directory.writeUInt16LE(tag!, 2 + k * 12);
      directory.writeUInt16LE(type!, 4 + k * 12);
      directory.writeUInt32LE(count!, 6 + k * 12);
      directory.writeUInt32LE(value!, 10 + k * 12);
    });
    const head = Buffer.from("II*\0\0\0\0\0", "latin1");
    head.writeUInt32LE(starts[1]! + strips[1]!.length, 4);
    const raster = readRaster(Buffer.concat([head, doubles, lists, ...strips, directory]));
    assert.deepEqual([raster.west, raster.north, raster.pixel, raster.width], [724000, 5431000, 1, width]);
    assert.deepEqual(raster.data, heights);
  }
  assert.throws(() => readRaster(Buffer.from("not a raster")));
});
