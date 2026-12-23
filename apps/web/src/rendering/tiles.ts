import * as T from "three";
import type { SignalCycle } from "#core/algorithms/traffic/signalCycle.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import { tileSize, type Layer } from "#core/regensburg/roadMesh.ts";
import { bearing, mapPoint, move } from "#core/algorithms/roads/geometry.ts";
import { laneWidth, roadWidth } from "#core/algorithms/roads/lanes.ts";
import { groundHeight, waterLevel } from "#core/regensburg/terrain.ts";
import type { Point, Road } from "#core/data/roads.ts";
import type { PlacedSign } from "#core/regensburg/signPlan.ts";
import { builtUp } from "#core/regensburg/density.ts";
import { alongStrips } from "#core/regensburg/fronts.ts";
import { withoutLandscape, type LandscapeSource } from "#core/regensburg/landscape.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { createBuildings } from "./buildings.ts";
import { createGreenery } from "./greenery.ts";
import { signalPoles, type NamePlan } from "#core/regensburg/nameSigns.ts";
import { createLandscape, groundTones } from "./landscape.ts";
import { createNameBoards } from "./nameBoards.ts";
import { createStreetProps, createTowers } from "./streetProps.ts";
import { createGroundPhotos } from "./groundPhotos.ts";
import type { GroundIndex } from "#core/regensburg/groundPhoto.ts";
import type { TileLayer } from "./tileLayer.ts";
import type { SignAtlas } from "./signAtlas.ts";

// Tiles are loaded within this distance of the car, in metres.
export const viewRadius = 520;

const colours: Record<Exclude<Layer, "water" | "paint">, number> = {
  asphalt: 0x8f9091,
  shared: 0xa3968a,
  paving: 0xb7b1a5,
  cycle: 0x9a5a4d,
  kerb: 0xd6d2c6,
  gravel: 0x9b9583,
  verge: 0x75854f,
  concrete: 0xb0b2ae,
  ceiling: 0x7d807f,
  island: 0x6c8049,
};
const unit = new T.BoxGeometry();
const disc = new T.CircleGeometry(0.15, 20);
const phases = [0xff2a22, 0xffb514, 0x12f07a];
const dark = new T.Color(0x2b3138);

// A small repeating grain, so that large flat areas show speed and scale.
function grain(size: number, contrast: number, blotch: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  const image = c.createImageData(size, size);
  let seed = 7;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const coarse = Array.from({ length: 256 }, random);
  const soft = (x: number, y: number) => {
    const [u, v] = [(x / size) * 16, (y / size) * 16];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = (a: number, b: number) => coarse[((b + 16) % 16) * 16 + ((a + 16) % 16)]!;
    const [s, t] = [u - i, v - j].map((n) => n * n * (3 - 2 * n)) as [number, number];
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  };
  for (let i = 0; i < size * size; i++) {
    const value = 255 - contrast * random() - blotch * soft(i % size, Math.floor(i / size));
    image.data.set([value, value, value, 255], i * 4);
  }
  c.putImageData(image, 0, 0);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Ground is never one even colour. Soft patches in world space, a few metres
// and a few dozen metres across, also hide the repetition of the grain.
function uneven(material: T.MeshLambertMaterial, strength: number) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPatch;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPatch = (modelMatrix * vec4(position, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec2 vPatch;
float hashAt(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 17.17); }
float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hashAt(i), hashAt(i + vec2(1, 0)), f.x), mix(hashAt(i + vec2(0, 1)), hashAt(i + vec2(1, 1)), f.x), f.y); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float patches = 0.5 * soft(vPatch * 0.045) + 0.3 * soft(vPatch * 0.31) + 0.2 * soft(vPatch * 1.7);
diffuseColor.rgb *= 1.0 + ${strength.toFixed(2)} * (patches - 0.5);`,
      );
  };
}

// Fields change colour across irregular plots, meadows stay near the roads.
const crops = [0x98a05f, 0x7b8f4c, 0xb8aa72, 0x889a5e, 0xa39470, 0x72874a].map((c) => new T.Color(c));
const cobbles = new T.Color(0xaaa496);
const greyPath = new T.Color(0x9b9994);
const stone = new T.Color(0xb3a58e);
const meadow = new T.Color(0x768750);
function plot(x: number, z: number) {
  const size = 150;
  const [i, j] = [Math.floor(x / size), Math.floor(z / size)];
  let best = Infinity,
    hash = 0;
  for (let a = i - 1; a <= i + 1; a++)
    for (let b = j - 1; b <= j + 1; b++) {
      let n = Math.imul(a * 374761393 + b * 668265263, 1274126177);
      n = (n ^ (n >>> 15)) >>> 0;
      const d = Math.hypot(x - (a + (n % 97) / 97) * size, z - (b + ((n >>> 9) % 89) / 89) * size);
      if (d < best) [best, hash] = [d, n];
    }
  return crops[(hash >>> 4) % crops.length]!;
}

type Lamp = { mesh: T.InstancedMesh; first: number; clock?: (t: number) => number; shown: number };
type Tile = { group: T.Group; lamps: Lamp[]; signs: PlacedSign[] };

export function createTiles(scene: T.Scene, map: Regensburg, atlas: SignAtlas, cycle: SignalCycle, surroundings?: SurroundingsSource, names?: NamePlan, landscape?: LandscapeSource, aerial?: GroundIndex) {
  const { city, net, terrain, traffic, surface, mesher } = map;
  const key = (i: number, j: number) => i + ":" + j;
  const keyOf = ([x, z]: Point) => key(Math.floor(x / tileSize), Math.floor(z / tileSize));
  function byTile<A>(items: readonly A[], at: (item: A) => Point) {
    const out = new Map<string, A[]>();
    for (const item of items) {
      const k = keyOf(at(item));
      if (!out.has(k)) out.set(k, []);
      out.get(k)!.push(item);
    }
    return out;
  }
  const roads = new Map(city.roads.map((r) => [r.id, r]));
  const signs = byTile(traffic.signs as PlacedSign[], mapPoint);
  const controls = byTile(net.controls, (c) => c.point);
  const lamps = byTile(map.lamps, (p) => p);

  const fine = grain(256, 46, 26),
    grass = grain(256, 34, 62);
  const solid = new T.MeshLambertMaterial({ vertexColors: true, map: fine, side: T.DoubleSide });
  const land = new T.MeshLambertMaterial({ vertexColors: true, map: grass });
  const paint = new T.MeshLambertMaterial({ color: 0xf4f3ea, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  uneven(solid, 0.45);
  uneven(land, 0.75);
  const water = new T.MeshStandardMaterial({ color: 0x5f8ea6, roughness: 0.25, metalness: 0.1 });
  const hardware = new T.MeshLambertMaterial();
  const bulb = new T.MeshBasicMaterial({ toneMapped: false });

  const dense = surroundings && builtUp(surroundings.buildings);
  const town = alongStrips(surroundings?.fronts?.paved),
    setts = alongStrips(surroundings?.fronts?.setts, 0.5),
    plainCycle = alongStrips(surroundings?.fronts?.greyCycle);
  const paved = dense && ((p: Point) => Math.max(dense(p), town(p)));
  const photos = aerial && createGroundPhotos(aerial, { land, solid }, surroundings?.buildings, paved);
  // Some mapped things have a better shape in the landscape layer.
  const beside = surroundings && landscape ? withoutLandscape(surroundings, landscape) : surroundings;
  const scenery: TileLayer[] = beside
    ? [createBuildings, createGreenery, createStreetProps].map((create) => create(map, beside))
    : [];
  if (surroundings && landscape) scenery.push(createLandscape(map, landscape, surroundings));
  const mapped = landscape && groundTones(landscape);
  if (names) scenery.push(createNameBoards(names));
  const tiles = new Map<string, Tile>();
  const matrix = new T.Matrix4(),
    turn = new T.Quaternion(),
    euler = new T.Euler(0, 0, 0, "YXZ"),
    place = new T.Vector3(),
    scale = new T.Vector3(),
    colour = new T.Color();

  function mesh(positions: number[], material: T.Material, colors?: number[], repeat = 5) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    const uv = new Float32Array((positions.length / 3) * 2);
    for (let i = 0; i < uv.length; i += 2) {
      uv[i] = positions[(i / 2) * 3]! / repeat;
      uv[i + 1] = positions[(i / 2) * 3 + 2]! / repeat;
    }
    // Large map coordinates would lose texture precision.
    const [u0, v0] = [Math.floor(uv[0] ?? 0), Math.floor(uv[1] ?? 0)];
    for (let i = 0; i < uv.length; i += 2) {
      uv[i] = uv[i]! - u0;
      uv[i + 1] = uv[i + 1]! - v0;
    }
    geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
    if (colors) geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    const m = new T.Mesh(geometry, material);
    m.receiveShadow = true;
    return m;
  }
  // Keep vertices relative to the tile. Shaders use 32-bit floats.
  function shift(positions: number[], x: number, z: number) {
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = positions[i]! - x;
      positions[i + 2] = positions[i + 2]! - z;
    }
  }

  function build(i: number, j: number): Tile {
    const group = new T.Group();
    const [ox, oz] = [i * tileSize, j * tileSize];
    group.position.set(ox, 0, oz);
    const data = mesher.build(i, j);
    const { layers, ground } = data;
    photos?.mark(i, j, data);

    // Banks beside the road take the photo of the tile that they lie on.
    const sheets = new Map<T.Material, { positions: number[]; tint: number[] }>([[solid, { positions: [], tint: [] }]]);
    function sheet(values: number[], k: number) {
      const middle = (n: number) => Math.floor((values[k + n]! + values[k + n + 3]! + values[k + n + 6]!) / 3 / tileSize);
      const material = photos?.materialAt("solid", key(i, j), middle(0), middle(2)) ?? solid;
      if (!sheets.has(material)) sheets.set(material, { positions: [], tint: [] });
      return sheets.get(material)!;
    }
    for (const [name, hex] of Object.entries(colours) as [keyof typeof colours, number][]) {
      const values = layers[name];
      colour.set(hex);
      let { positions, tint } = sheets.get(solid)!;
      for (let k = 0; k < values.length; k += 3) {
        if (photos && name === "verge" && k % 9 === 0) ({ positions, tint } = sheet(values, k));
        positions.push(values[k]! - ox, values[k + 1]!, values[k + 2]! - oz);
        if (name === "verge" && paved) colour.set(hex).lerp(cobbles, paved([values[k]!, values[k + 2]!]));
        if (name === "cycle") colour.set(hex).lerp(greyPath, plainCycle([values[k]!, values[k + 2]!]));
        if (name === "asphalt") colour.set(hex).lerp(stone, setts([values[k]!, values[k + 2]!]));
        tint.push(colour.r, colour.g, colour.b);
      }
    }
    for (const [material, { positions, tint }] of sheets) {
      if (!positions.length) continue;
      const m = mesh(positions, material, tint);
      m.geometry.computeVertexNormals();
      group.add(m);
    }
    if (layers.paint.length) {
      shift(layers.paint, ox, oz);
      const m = mesh(layers.paint, paint);
      m.geometry.computeVertexNormals();
      group.add(m);
    }
    if (layers.water.length) {
      shift(layers.water, ox, oz);
      const m = mesh(layers.water, water);
      m.geometry.computeVertexNormals();
      group.add(m);
    }
    {
      const colors: number[] = [];
      for (let k = 0; k < ground.wild.length; k++) {
        const [x, z] = [ground.positions[k * 3]!, ground.positions[k * 3 + 2]!];
        colour.copy(meadow).lerp(mapped?.([x, z]) ?? plot(x, z), ground.wild[k]!);
        if (paved) colour.lerp(cobbles, paved([ground.positions[k * 3]!, ground.positions[k * 3 + 2]!]));
        colors.push(colour.r, colour.g, colour.b);
      }
      shift(ground.positions, ox, oz);
      const m = mesh(ground.positions, photos?.materialAt("land", key(i, j), i, j) ?? land, colors, 9);
      m.geometry.setIndex(ground.index);
      m.geometry.computeVertexNormals();
      group.add(m);
    }

    const boxes: { m: T.Matrix4; c: number }[] = [];
    function box(p: Point, y: number, yaw: number, size: [number, number, number], c: number, pitch = 0) {
      euler.set(pitch, -yaw, 0);
      boxes.push({
        m: matrix.compose(place.set(p[0] - ox, y, p[1] - oz), turn.setFromEuler(euler), scale.set(...size)).clone(),
        c,
      });
    }
    for (const r of data.rails) box(r.p, r.y + 0.62, r.yaw, [0.07, 0.31, r.length], 0xc3c9cc, r.pitch);
    for (const [k, r] of data.rails.entries()) if (k % 2 === 0 || r.length > 3) box(r.p, r.y + 0.28, r.yaw, [0.1, 0.72, 0.12], 0x9aa1a5);
    for (const { p, y, yaw } of data.posts) {
      box(p, y + 0.45, yaw, [0.12, 1.1, 0.1], 0xf1f1ec);
      box(p, y + 0.78, yaw, [0.125, 0.2, 0.105], 0x24282b);
    }
    for (const p of lamps.get(key(i, j)) ?? []) {
      const near = surface.near(...p).map((s) => ({ s, d: Math.abs((p[0] - s.x) * -s.uz + (p[1] - s.z) * s.ux) - s.half, a: (p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz })).filter(({ s, a }) => a > -1 && a < s.length + 1).sort((a, b) => a.d - b.d)[0];
      // Lamps detected above the carriageway belong to overhead wires.
      if (!near || near.d < 0.3 || near.d > 14 || net.paved!(p, near.s.road)) continue;
      const y = Math.max(mesher.groundAt(...p).y, net.height(p, near.s.road) - 0.6);
      const yaw = bearing([0, 0], [near.s.ux, near.s.uz]) + ((p[0] - near.s.x) * -near.s.uz + (p[1] - near.s.z) * near.s.ux > 0 ? 0 : Math.PI);
      box(p, y + 3.4, yaw, [0.11, 7.2, 0.11], 0x8b9396);
      box(move(p, yaw, 0, -0.55), y + 7, yaw, [1.3, 0.09, 0.2], 0x757d81);
    }

    const heads: { p: Point; y: number; yaw: number; size: number; control: number }[] = [];
    const clocks: (Lamp["clock"] | undefined)[] = [];
    for (const c of controls.get(key(i, j)) ?? []) {
      if (c.stop || c.giveWay || !c.lanes) continue;
      const { road, point, yaw, edge, lanes } = c;
      const width = laneWidth(road);
      const y = net.height(point, road);
      const [first, second] = signalPoles(net, c);
      if (!first) continue;
      const { p: pole, out: right } = first;
      const id = clocks.push(cycle.clockFor(c.node, road.id, yaw)) - 1;
      const head = (p: Point, up: number, size: number) => {
        box(p, y + up, yaw, [0.34 * size, 1 * size, 0.22], 0x20272c);
        heads.push({ p, y: y + up, yaw, size, control: id });
      };
      const over = lanes > 1 && road.setting !== "motorway";
      box(pole, y + (over ? 2.85 : 1.65), yaw, [0.13, over ? 5.9 : 3.5, 0.13], 0x6d7579);
      head(move(pole, yaw, -0.17), 2.75, 1);
      if (over) {
        const span = right - (edge - (lanes * width) / 2);
        box(move(pole, yaw, 0, -span / 2), y + 5.75, yaw, [span, 0.12, 0.12], 0x6d7579);
        head(move(pole, yaw, -0.17, -span), 5.35, 1.15);
      }
      if (second) {
        const left = second.p;
        box(left, y + 1.65, yaw, [0.13, 3.5, 0.13], 0x6d7579);
        head(move(left, yaw, -0.17), 2.75, 1);
      }
    }

    const here = signs.get(key(i, j)) ?? [];
    const faces = atlas.batch();
    for (const q of here) {
      const road = roads.get(q.candidateWay!)!;
      const p = mapPoint(q);
      const yaw = ((q.heading ?? 0) * Math.PI) / 180;
      const y = net.height(p, road) + (Math.abs(offsetOf(road, p)) > roadWidth(road) / 2 + 1 && road.setting !== "urban" ? -0.05 : 0.05);
      const stack = (q.stack ?? [q.code!]).filter(atlas.has);
      if (!stack.length) continue;
      const island = stack[0] === "222" && !/^(motorway|trunk)/.test(road.kind ?? "");
      const size = island ? 0.62 : road.setting === "motorway" ? 1.05 : road.setting === "rural" ? 0.84 : 0.7;
      const base = island ? 1.15 : 2.15;
      const top = base + (stack.length - 1) * (size + 0.06);
      stack.forEach((code, k) => faces.add(code, [p[0] - ox, y + top - k * (size + 0.06), p[1] - oz], yaw, size * (code === "310" || code === "311" ? 1.5 : 1)));
      box(move(p, yaw, 0.05), y + top / 2 - 0.1, yaw, [0.06, top + 0.2, 0.06], 0x8e979b);
      // The amber band marks a sign nobody has photographed.
      if (q.origin === "inferred") box(move(p, yaw, 0.02), y + base - size / 2 - 0.16, yaw, [0.1, 0.13, 0.1], 0xff9d1c);
      if (island) {
        if (!mesher.onRefuge(p)) box(p, y - 0.02, yaw, [0.9, 0.26, 3.2], 0xcfcabd);
        for (const k of [0, 1, 2]) box(move(p, yaw, -0.06), y + 0.42 + 0.16 * k, yaw, [0.4, 0.16, 0.06], k % 2 ? 0xf2f2ee : 0xd8322b);
      }
    }
    for (const m of faces.meshes()) group.add(m);

    if (boxes.length) {
      const m = new T.InstancedMesh(unit, hardware, boxes.length);
      boxes.forEach((b, k) => {
        m.setMatrixAt(k, b.m);
        m.setColorAt(k, colour.set(b.c));
      });
      m.castShadow = true;
      group.add(m);
    }
    const lights: Lamp[] = [];
    if (heads.length) {
      const m = new T.InstancedMesh(disc, bulb, heads.length * 3);
      heads.forEach((h, k) => {
        for (const n of [0, 1, 2]) {
          const p = move(h.p, h.yaw, -0.125);
          euler.set(0, -h.yaw, 0);
          m.setMatrixAt(k * 3 + n, matrix.compose(place.set(p[0] - ox, h.y + (1 - n) * 0.31 * h.size, p[1] - oz), turn.setFromEuler(euler), scale.setScalar(h.size * 0.85)));
          m.setColorAt(k * 3 + n, dark);
        }
        lights.push({ mesh: m, first: k * 3, clock: clocks[h.control], shown: -2 });
      });
      group.add(m);
    }
    for (const add of scenery) add(group, i, j);
    group.updateMatrixWorld(true);
    group.matrixAutoUpdate = false;
    scene.add(group);
    return { group, lamps: lights, signs: here };
  }
  function offsetOf(road: Road, p: Point) {
    let best = Infinity;
    for (const s of surface.strips(road)) {
      const a = (p[0] - s.x) * s.ux + (p[1] - s.z) * s.uz;
      const d = (p[0] - s.x) * -s.uz + (p[1] - s.z) * s.ux;
      if (a > -2 && a < s.length + 2 && Math.abs(d) < Math.abs(best)) best = d;
    }
    return best;
  }

  function drop(tile: Tile) {
    scene.remove(tile.group);
    tile.group.traverse((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
      else if (o instanceof T.Mesh) o.geometry.dispose();
    });
  }

  // Hills and river beyond the detailed tiles, on a coarse grid. It leaves
  // out the surroundings of the car, where it would cut through steep slopes.
  const hole = { value: new T.Vector2(1e6, 1e6) };
  const far = new T.MeshLambertMaterial({ vertexColors: true, map: grass });
  far.onBeforeCompile = (shader) => {
    shader.uniforms.hole = hole;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGround;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGround = position.xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGround;\nuniform vec2 hole;")
      .replace("void main() {", `void main() {\nif (distance(vGround, hole) < ${(viewRadius - tileSize * 0.8).toFixed(1)}) discard;`);
  };
  function horizon() {
    const step = 90;
    const columns = Math.floor(((terrain.columns - 2) * terrain.spacing) / step),
      rows = Math.floor(((terrain.rows - 2) * terrain.spacing) / step);
    const positions: number[] = [],
      colors: number[] = [],
      index: number[] = [];
    const wet = new T.Color(0x6c97ab);
    for (let v = 0; v <= rows; v++)
      for (let u = 0; u <= columns; u++) {
        const p: Point = [u * step - terrain.origin[0] * terrain.spacing, v * step - terrain.origin[1] * terrain.spacing];
        const river = waterLevel(terrain, p) !== undefined;
        positions.push(p[0], groundHeight(terrain, p) - 7, p[1]);
        const c = river ? wet : (mapped?.(p) ?? plot(...p));
        colors.push(c.r, c.g, c.b);
        if (u < columns && v < rows) {
          const a = v * (columns + 1) + u;
          index.push(a, a + columns + 1, a + 1, a + 1, a + columns + 1, a + columns + 2);
        }
      }
    const m = mesh(positions, far, colors, 60);
    m.geometry.setIndex(index);
    m.geometry.computeVertexNormals();
    m.receiveShadow = false;
    scene.add(m);
  }
  horizon();
  if (surroundings) scene.add(createTowers(map, surroundings));

  let queue: [number, number][] = [];
  let centre = "";
  let visible: PlacedSign[] = [];
  // Build the tiles around the car and forget those far behind. Only one
  // tile is built per frame while driving, so streaming never stalls.
  function update(p: Point, everything: boolean) {
    const [i, j] = [Math.floor(p[0] / tileSize), Math.floor(p[1] / tileSize)];
    if (key(i, j) !== centre) {
      hole.value.set((i + 0.5) * tileSize, (j + 0.5) * tileSize);
      centre = key(i, j);
      const reach = Math.ceil(viewRadius / tileSize);
      const wanted = new Map<string, [number, number]>();
      for (let a = i - reach; a <= i + reach; a++)
        for (let b = j - reach; b <= j + reach; b++) if (Math.hypot(a - i, b - j) * tileSize <= viewRadius) wanted.set(key(a, b), [a, b]);
      for (const [k, tile] of tiles)
        if (!wanted.has(k)) {
          const [a, b] = k.split(":").map(Number) as [number, number];
          if (Math.hypot(a - i, b - j) * tileSize < viewRadius + tileSize * 1.5) continue;
          drop(tile);
          photos?.release(k);
          tiles.delete(k);
        }
      queue = [...wanted]
        .filter(([k]) => !tiles.has(k))
        .map(([, t]) => t)
        .sort((a, b) => Math.hypot(b[0] - i, b[1] - j) - Math.hypot(a[0] - i, a[1] - j));
      visible = [];
    }
    let built = false;
    while (queue.length) {
      const [a, b] = queue.pop()!;
      tiles.set(key(a, b), build(a, b));
      built = true;
      if (!everything) break;
    }
    if (everything || !built) photos?.settle(everything);
    if (built || !visible.length) visible = [...tiles.values()].flatMap((t) => t.signs);
    // Every layer has to be asked, or its news would come up again later.
    const news = [photos?.news(), ...scenery.map((layer) => layer.news?.())];
    return news.includes(true) || built;
  }
  // An approach without a clock stays dark. A lasting red would suggest a
  // working signal and leave drivers waiting for ever.
  function signals(seconds: number) {
    let changed = false;
    for (const tile of tiles.values())
      for (const lamp of tile.lamps) {
        const phase = lamp.clock?.(seconds) ?? -1;
        if (phase === lamp.shown) continue;
        lamp.shown = phase;
        changed = true;
        for (const n of [0, 1, 2]) {
          const on = phase === n || (phase === 3 && n < 2);
          lamp.mesh.setColorAt(lamp.first + n, on ? colour.set(phases[n]!) : dark);
        }
        lamp.mesh.instanceColor!.needsUpdate = true;
      }
    return changed;
  }
  return {
    update,
    signals,
    get signs() {
      return visible;
    },
    get count() {
      return tiles.size;
    },
  };
}
