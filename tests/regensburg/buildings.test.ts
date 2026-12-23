import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBuildingMesher, hip, signedArea, triangulate } from "#core/regensburg/buildingMesh.ts";
import { openRegensburg } from "#core/regensburg/city.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { heightOn } from "#core/regensburg/surface.ts";
import { packLine, type PackedBuilding, type SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Point } from "#core/data/roads.ts";

const map = openRegensburg(JSON.parse(readFileSync("public/regensburg.json", "utf8")));
const source: SurroundingsSource = JSON.parse(readFileSync("public/surroundings.json", "utf8"));
// The old town and the surroundings of the TÜV, however large the file is.
const some = source.buildings.filter(({ 5: o }) => (o[0]! > -30400 && o[0]! < -17600 && o[1]! > 6400 && o[1]! < 12800) || (Math.abs(o[0]!) < 16000 && Math.abs(o[1]!) < 8000));
const mesher = createBuildingMesher(map, some);
const tiles = mesher.keys.map((key) => {
  const [i, j] = key.split(":").map(Number) as [number, number];
  return { i, j, ...mesher.build(i, j) };
});

test("no wall stands on asphalt, except above a passage", () => {
  let checked = 0;
  const wrong = new Set<string>();
  for (const { i, j, walls } of tiles) {
    const { positions: p, normals, index } = walls;
    for (let k = 0; k < index.length; k += 3) {
      if (normals[index[k]! * 3 + 1]) continue;
      const corner = [0, 1, 2].map((n) => index[k + n]! * 3);
      const low = Math.min(...corner.map((c) => p[c + 1]!));
      const [a, b] = [corner[0]!, corner.find((c) => p[c] !== p[corner[0]!] || p[c + 2] !== p[corner[0]! + 2])!];
      const length = Math.hypot(p[b]! - p[a]!, p[b + 2]! - p[a + 2]!);
      for (let at = 0.05; at < length; at += 0.7) {
        const t = at / length;
        const [x, z] = [i * tileSize + p[a]! * (1 - t) + p[b]! * t, j * tileSize + p[a + 2]! * (1 - t) + p[b + 2]! * t];
        checked++;
        for (const s of map.surface.near(x, z)) {
          const along = (x - s.x) * s.ux + (z - s.z) * s.uz;
          if (along < 0 || along > s.length || Math.abs((x - s.x) * -s.uz + (z - s.z) * s.ux) > s.half) continue;
          if (low < heightOn(s, along) + 4.5) wrong.add(s.road.id + " " + s.road.kind);
        }
      }
    }
  }
  assert.ok(checked > 50000);
  assert.deepEqual([...wrong], []);
});

test("only a few buildings give up their place to a road", () => {
  const total = (k: "drawn" | "dropped" | "clipped") => tiles.reduce((n, t) => n + t[k], 0);
  assert.ok(total("drawn") > 1000);
  assert.ok(total("dropped") < total("drawn") * 0.02, String(total("dropped")));
  assert.ok(total("clipped") < total("drawn") * 0.05, String(total("clipped")));
});

test("the geometry is finite and wound towards its normals", () => {
  for (const { walls, roofs } of tiles)
    for (const { positions: p, normals, uvs, index } of [walls, roofs]) {
      assert.ok(p.every(Number.isFinite) && uvs.every(Number.isFinite));
      let wrong = 0;
      for (let k = 0; k < index.length; k += 3) {
        const [a, b, c] = [index[k]! * 3, index[k + 1]! * 3, index[k + 2]! * 3];
        const u = [0, 1, 2].map((n) => p[b + n]! - p[a + n]!),
          v = [0, 1, 2].map((n) => p[c + n]! - p[a + n]!);
        const face = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
        const agree = face.reduce((sum, f, n) => sum + (f * normals[a + n]!) / 127, 0);
        // Slivers have no side to speak of.
        if (agree < -0.01) wrong++;
      }
      assert.equal(wrong, 0);
    }
});

test("walls face outwards whichever way the outline was drawn", () => {
  const far: Point = [-9000, -9000];
  const square = [[0, 0], [12, 0], [12, 9], [0, 9]].map(([x, z]): Point => [far[0] + x!, far[1] + z!]);
  for (const ring of [square, [...square].reverse()]) {
    const m = createBuildingMesher(map, [[1, 2, 0, 1, "", packLine(ring)] as PackedBuilding]);
    const [i, j] = m.keys[0]!.split(":").map(Number) as [number, number];
    const { walls } = m.build(i, j);
    const middle = [far[0] + 6 - i * tileSize, far[1] + 4.5 - j * tileSize];
    for (let k = 0; k < walls.positions.length; k += 3) {
      if (walls.normals[k + 1]) continue;
      assert.ok((walls.positions[k]! - middle[0]!) * walls.normals[k]! + (walls.positions[k + 2]! - middle[1]!) * walls.normals[k + 2]! > 0);
    }
  }
});

test("each building belongs to one tile", () => {
  const kept = [...mesher.index.values()].flatMap((b) => b.items);
  assert.equal(kept.length, some.length);
  assert.equal(new Set(kept).size, kept.length);
});

test("roofs cover concave outlines completely", () => {
  const ell: Point[] = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 18], [0, 18]];
  assert.ok(signedArea(ell) > 0);
  const covered = (shapes: Point[][]) => shapes.reduce((sum, s) => sum + Math.abs(signedArea(s)), 0);
  const t = triangulate(ell);
  const triangles = Array.from({ length: t.length / 3 }, (_, k) => [ell[t[k * 3]!]!, ell[t[k * 3 + 1]!]!, ell[t[k * 3 + 2]!]!]);
  assert.ok(Math.abs(covered(triangles) - signedArea(ell)) < 1e-6);
  const roof = hip(ell, 6);
  assert.ok(roof.depth > 3.5);
  assert.ok(Math.abs(covered([...roof.faces.map((f) => [f.a, f.b, f.c, f.d]), roof.rest]) - signedArea(ell)) < 0.3);
});

test("a tile is built within a frame", () => {
  const many = Array.from({ length: Math.ceil(37000 / source.buildings.length) }, () => source.buildings).flat();
  // Other tests share the processor, so only the time spent on it counts, in
  // the best of three runs.
  const fastest = (work: () => void) =>
    Math.min(
      ...[1, 2, 3].map(() => {
        const from = process.cpuUsage();
        work();
        const { user, system } = process.cpuUsage(from);
        return (user + system) / 1000;
      }),
    );
  assert.ok(fastest(() => createBuildingMesher(map, many)) < 300);
  const buildings = tiles.reduce((n, t) => n + t.drawn, 0);
  // It takes about 0.13 ms alone.
  assert.ok(fastest(() => tiles.forEach(({ i, j }) => mesher.build(i, j))) / buildings < 0.3);
});
