import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Regensburg } from "#core/regensburg/city.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { createPropPlan, type PlacedProp } from "#core/regensburg/streetProps.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { createCar } from "../models/vehicles/car.ts";
import type { TileLayer } from "./tileLayer.ts";

const cube = new T.BoxGeometry();
const round = new T.CylinderGeometry(0.5, 0.5, 1, 14);
const cone = new T.ConeGeometry(0.5, 1, 14);
type Part = { shape: "cube" | "round" | "cone" | "glass"; at: [number, number, number]; size: [number, number, number]; colour: number };

// Colours of cars in Germany: mostly grey, black and white.
const paints = [0x23252b, 0x3a3d42, 0xa7adb3, 0xc9ccce, 0xeeeeea, 0xf4f3ea, 0x5d6167, 0x223966, 0x2f5f8a, 0x8e2a26, 0x1c1d20, 0x7b7f84];

// One solid shape in place of the many parts of a moving car, so that a whole
// street of parked cars costs two draw calls.
function parkedCar() {
  const { body, paint } = createCar();
  body.updateMatrixWorld(true);
  const painted: T.BufferGeometry[] = [],
    fixed: T.BufferGeometry[] = [];
  body.traverse((o) => {
    if (!(o instanceof T.Mesh) || !o.visible) return;
    const material = o.material as T.MeshStandardMaterial;
    if (material.map || (material.transparent && material.opacity < 0.2)) return;
    const g = (o.geometry as T.BufferGeometry).index ? (o.geometry as T.BufferGeometry).toNonIndexed() : (o.geometry as T.BufferGeometry).clone();
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
    g.applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (material === paint) return void painted.push(g);
    const n = g.attributes.position!.count;
    const colours = new Float32Array(n * 3);
    const c = material.color ?? new T.Color(0x222222);
    for (let k = 0; k < n; k++) c.toArray(colours, k * 3);
    g.setAttribute("color", new T.BufferAttribute(colours, 3));
    fixed.push(g);
  });
  return { painted: mergeGeometries(painted), fixed: mergeGeometries(fixed) };
}

function partsOf(q: PlacedProp): Part[] {
  const { kind, h } = q;
  const tone = q.colour ? parseInt(q.colour, 16) : undefined;
  const parts: Part[] = [];
  const add = (shape: Part["shape"], at: Part["at"], size: Part["size"], colour: number) => parts.push({ shape, at, size, colour });
  const pole = (height: number, thick: number, colour: number) => add("round", [0, height / 2 - 0.2, 0], [thick, height + 0.4, thick], colour);
  // Towards -z is the front.
  if (kind === "shelter") {
    const [w, d] = [q.w ?? 4.2, q.d ?? 1.5];
    const frame = tone ?? 0x3d4448;
    for (const x of [-w / 2, 0, w / 2]) add("cube", [x, h / 2 - 0.1, d / 2], [0.08, h + 0.2, 0.08], frame);
    for (const x of [-w / 2, w / 2]) add("cube", [x, h / 2 - 0.1, -d / 2 + 0.2], [0.08, h + 0.2, 0.08], frame);
    add("cube", [0, h + 0.05, -0.05], [w + 0.3, 0.12, d + 0.4], frame);
    add("glass", [0, h / 2 + 0.1, d / 2], [w, h - 0.4, 0.03], 0xbfd6d8);
    add("glass", [-w / 2, h / 2 + 0.1, 0.1], [0.03, h - 0.4, d - 0.3], 0xbfd6d8);
    add("cube", [w / 2, h / 2, 0.1], [0.14, h - 0.5, d - 0.4], 0xd9dcd8);
    add("cube", [-0.4, 0.48, d / 2 - 0.35], [w * 0.6, 0.06, 0.38], 0x8a6f4e);
  } else if (kind === "flag") {
    pole(h, 0.1, 0xd8dbdd);
    add("cube", [0.5, h - 1.75, 0], [0.92, 3.3, 0.03], tone ?? 0x2f6fb0);
  } else if (kind === "maypole") {
    for (let y = -0.2; y < h; y += 0.9) add("round", [0, y + 0.45, 0], [0.26, 0.9, 0.26], Math.round(y / 0.9) % 2 ? 0xf3f3ee : 0x2f6fb0);
    for (let k = 1; k <= 5; k++) {
      const y = h * (0.35 + 0.11 * k);
      add("cube", [0, y, 0], [2.6 - k * 0.25, 0.08, 0.08], 0x6d5136);
      for (const x of [-1, 1]) add("cube", [x * (1.05 - k * 0.1), y + 0.4, 0], [0.5, 0.65, 0.05], k % 2 ? 0xe9e4d2 : 0x3f74a8);
    }
    add("round", [0, h * 0.86, 0], [1.5, 0.22, 1.5], 0x3f6a36);
  } else if (kind === "mast") {
    pole(h, 0.55, tone ?? 0xb9bec0);
    for (const y of [h * 0.78, h * 0.92]) add("round", [0, y, 0], [2.6, 0.2, 2.6], 0xa6abad);
    for (const x of [-0.8, 0.8]) for (const y of [h * 0.84, h * 0.97]) add("cube", [x, y, 0], [0.3, 2, 0.3], 0xe6e8e8);
  } else if (kind === "lamp") {
    pole(h, 0.12, tone ?? 0x7e878a);
    add("cube", [0, h - 0.05, -0.7], [0.09, 0.09, 1.5], tone ?? 0x7e878a);
    add("cube", [0, h - 0.08, -1.45], [0.28, 0.14, 0.7], 0x5b6366);
  } else if (kind === "column") {
    add("round", [0, h / 2 - 0.1, 0], [1.25, h + 0.2, 1.25], tone ?? 0xc9b79a);
    add("round", [0, h + 0.05, 0], [1.45, 0.2, 1.45], 0x5a6a5e);
  } else if (kind === "fountain") {
    add("round", [0, 0.25, 0], [(q.w ?? 3) * 1, 0.6, (q.w ?? 3) * 1], tone ?? 0xcfcabd);
    add("round", [0, 0.56, 0], [(q.w ?? 3) * 0.86, 0.02, (q.w ?? 3) * 0.86], 0x7fa3ae);
    add("round", [0, h / 2, 0], [0.5, h, 0.5], tone ?? 0xcfcabd);
    add("round", [0, h, 0], [1.1, 0.25, 1.1], tone ?? 0xcfcabd);
  } else if (kind === "parasol") {
    pole(2.5, 0.06, 0xd8d4c8);
    add("cone", [0, 2.6, 0], [3, 0.6, 3], tone ?? 0xb3302a);
  } else if (kind === "canopy") {
    const [w, d] = [q.w ?? 12, q.d ?? 8];
    add("cube", [0, h, 0], [w, 0.9, d], tone ?? 0xe8e8e4);
    for (const x of [-w / 2 + 1.2, w / 2 - 1.2]) for (const z of d > 7 ? [-d / 2 + 1.4, d / 2 - 1.4] : [0]) add("cube", [x, h / 2 - 0.2, z], [0.35, h, 0.35], 0xb8bcbd);
    add("cube", [0, 0.1, 0], [w * 0.6, 0.25, 1.1], 0xb0aea6);
    for (const x of [-w * 0.18, w * 0.18]) add("cube", [x, 1.05, 0], [0.9, 1.7, 0.5], 0xe9ebea);
  } else {
    const w = q.w ?? 12;
    for (const x of [-w / 2, w / 2]) add("cube", [x, h / 2, 0], [0.35, h + 0.4, 0.35], tone ?? 0x868e92);
    for (const y of [h - 0.1, h - 0.95]) add("cube", [0, y, 0], [w, 0.22, 0.3], tone ?? 0x868e92);
  }
  return parts;
}

export function createStreetProps(map: Regensburg, source: SurroundingsSource): TileLayer {
  if (!source.fronts) return () => {};
  const plan = createPropPlan(map, source.fronts, source.buildings);
  const plain = new T.MeshLambertMaterial();
  const glass = new T.MeshLambertMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
  const shapes = { cube, round, cone, glass: cube };
  let car: ReturnType<typeof parkedCar> | undefined;
  const lacquer = new T.MeshStandardMaterial({ roughness: 0.35, metalness: 0.25, side: T.DoubleSide }),
    trim = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const colour = new T.Color(),
    matrix = new T.Matrix4(),
    local = new T.Matrix4(),
    turn = new T.Quaternion(),
    still = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    one = new T.Vector3(1, 1, 1);
  return (group, i, j) => {
    const [ox, oz] = [i * tileSize, j * tileSize];
    const parts = plan.props(i, j).flatMap((q) => {
      turn.setFromAxisAngle(up, (-q.faces * Math.PI) / 180);
      const place = new T.Matrix4().compose(new T.Vector3(q.at[0] - ox, q.y, q.at[1] - oz), turn, one);
      return partsOf(q).map((part) => ({ part, place }));
    });
    for (const name of ["cube", "round", "cone", "glass"] as const) {
      const own = parts.filter((p) => p.part.shape === name);
      if (!own.length) continue;
      const m = new T.InstancedMesh(shapes[name], name === "glass" ? glass : plain, own.length);
      own.forEach(({ part, place }, k) => {
        local.compose(new T.Vector3(...part.at), still, new T.Vector3(...part.size));
        m.setMatrixAt(k, matrix.multiplyMatrices(place, local));
        m.setColorAt(k, colour.set(part.colour));
      });
      m.castShadow = name !== "glass";
      group.add(m);
    }
    const cars = plan.cars(i, j);
    if (!cars.length) return;
    car ??= parkedCar();
    const meshes = [new T.InstancedMesh(car.painted, lacquer, cars.length), new T.InstancedMesh(car.fixed, trim, cars.length)] as const;
    cars.forEach(({ p, y, yaw, tone }, k) => {
      matrix.compose(new T.Vector3(p[0] - ox, y, p[1] - oz), turn.setFromAxisAngle(up, -yaw), one);
      for (const m of meshes) m.setMatrixAt(k, matrix);
      meshes[0].setColorAt(k, colour.set(paints[Math.floor(tone * paints.length)]!));
    });
    for (const m of meshes) {
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  };
}
