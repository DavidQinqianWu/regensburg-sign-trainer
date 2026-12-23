import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Regensburg } from "#core/regensburg/city.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import { createPropPlan, type ParkedCar, type PlacedProp } from "#core/regensburg/streetProps.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { createCar } from "../models/vehicles/car.ts";
import type { TileLayer } from "./tileLayer.ts";

const cube = new T.BoxGeometry();
const round = new T.CylinderGeometry(0.5, 0.5, 1, 14);
const bunch = 5; // Parked cars that change their level of detail together.
const cone = new T.ConeGeometry(0.5, 1, 14);
// The onion dome of a baroque church tower with its lantern and spire, for a
// tower six metres wide. The parts of the survey's plain model fit inside.
const dome = new T.LatheGeometry(
  [[2.7, 0], [3.2, 0.1], [3.25, 0.4], [2.95, 0.6], [3.15, 1.2], [3.2, 1.8], [2.9, 2.5], [2.2, 3.1], [1.8, 3.5], [1.68, 3.9], [1.68, 5.6], [2.05, 5.8], [2.05, 6], [1.72, 6.1], [1.8, 6.6], [1.7, 7.1], [1.3, 7.7], [0.75, 8.3], [0.32, 8.9], [0.18, 9.6], [0.3, 9.8], [0.1, 10], [0.05, 11.6]].map(([r, y]) => new T.Vector2(r!, y!)),
  16,
);
type Part = { shape: "cube" | "round" | "cone" | "glass" | "dome"; at: [number, number, number]; size: [number, number, number]; colour: number };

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

// The same car from further away: body, cabin, wheels and lights only.
function plainCar() {
  const box = (w: number, h: number, l: number, x: number, y: number, z: number, roof = 1) => {
    const g = new T.BoxGeometry(w, h, l).toNonIndexed();
    g.deleteAttribute("uv");
    const p = g.attributes.position!;
    // A cabin is shorter and narrower at the roof than at the doors.
    if (roof < 1) for (let k = 0; k < p.count; k++) if (p.getY(k) > 0) p.setXYZ(k, p.getX(k) * (0.5 + roof / 2), p.getY(k), p.getZ(k) * roof);
    g.computeVertexNormals();
    return g.translate(x, y, z);
  };
  const dyed = (g: T.BufferGeometry, hex: number) => {
    const c = new T.Color(hex);
    g.setAttribute("color", new T.BufferAttribute(Float32Array.from({ length: g.attributes.position!.count * 3 }, (_, k) => [c.r, c.g, c.b][k % 3]!), 3));
    return g;
  };
  const wheels = [-0.8, 0.8].flatMap((x) =>
    [-1.31, 1.31].map((z) => {
      const g = new T.CylinderGeometry(0.318, 0.318, 0.2, 10).toNonIndexed();
      g.deleteAttribute("uv");
      return dyed(g.rotateZ(Math.PI / 2).translate(x, 0.318, z), 0x1c1d1f);
    }),
  );
  return {
    painted: mergeGeometries([box(1.76, 0.6, 3.98, 0, 0.56, 0), box(1.7, 0.06, 2.75, 0, 0.89, 0.4), box(1.4, 0.05, 1.4, 0, 1.45, 0.45)])!,
    fixed: mergeGeometries([
      ...wheels,
      dyed(box(1.66, 0.54, 2.8, 0, 1.17, 0.4, 0.52), 0x1d2429),
      dyed(box(1.72, 0.2, 4.06, 0, 0.32, 0), 0x202224),
      ...[-0.68, 0.68].flatMap((x) => [dyed(box(0.34, 0.14, 0.05, x, 0.66, -2.0), 0xe8e6da), dyed(box(0.36, 0.16, 0.05, x, 0.68, 2.0), 0xa01c18)]),
    ])!,
  };
}

function partsOf(q: PlacedProp): Part[] {
  const { kind, h } = q;
  const tone = q.colour ? parseInt(q.colour, 16) : undefined;
  const parts: Part[] = [];
  const add = (shape: Part["shape"], at: Part["at"], size: Part["size"], colour: number) => parts.push({ shape, at, size, colour });
  const pole = (height: number, thick: number, colour: number) => add("round", [0, height / 2 - 0.2, 0], [thick, height + 0.4, thick], colour);
  // Towards -z is the front.
  if (kind === "cupola") {
    const scale = (q.w ?? 6) / 6;
    add("dome", [0, h, 0], [scale, scale, scale], tone ?? 0x4f8f78);
    // Clocks on the four sides of the tower below.
    for (let k = 0; k < 4; k++) {
      const [s, c] = [Math.sin((k * Math.PI) / 2), Math.cos((k * Math.PI) / 2)];
      const plate = (size: number, out: number, high: number, wide: number, up: number, colour: number) =>
        add("cube", [s * out * scale, h - 2.2 + up, -c * out * scale], [Math.abs(c) * wide * scale + Math.abs(s) * size, high * scale, Math.abs(s) * wide * scale + Math.abs(c) * size], colour);
      plate(0.1, 2.78, 1.9, 1.9, 0, 0xf4f1e6);
      plate(0.1, 2.83, 0.75, 0.13, 0.33, 0x2a2a28);
      plate(0.1, 2.83, 0.13, 0.55, 0, 0x2a2a28);
    }
    return parts;
  }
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

// The telecommunication tower on the hill at Ziegetsdorf shows for kilometres.
// It stands out of the haze much further than everything else.
export function createTowers(map: Regensburg, source: SurroundingsSource) {
  const group = new T.Group();
  if (!source.fronts) return group;
  const plain = new T.MeshLambertMaterial();
  plain.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <fog_fragment>", "#ifdef USE_FOG\n  float haze = 0.28 * fogDensity * vFogDepth;\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-haze * haze));\n#endif");
  };
  plain.customProgramCacheKey = () => "tower";
  for (const { at, y, h } of createPropPlan(map, source.fronts).towers) {
    const part = (low: number, high: number, r0: number, r1: number, colour: number) => {
      const m = new T.Mesh(new T.CylinderGeometry(r1, r0, (high - low) * h, 20), plain.clone());
      m.material.color.set(colour);
      m.material.onBeforeCompile = plain.onBeforeCompile;
      m.material.customProgramCacheKey = plain.customProgramCacheKey;
      m.position.set(at[0], y + ((low + high) / 2) * h, at[1]);
      group.add(m);
    };
    const concrete = 0xb9b8ae;
    part(-0.05, 0.57, 3.6, 2.9, concrete);
    part(0.56, 0.575, 12, 17, 0x5d5f60);
    part(0.575, 0.635, 14.5, 14.5, 0xa9c4bd);
    part(0.635, 0.65, 17, 16.5, 0xd4d2c6);
    part(0.65, 0.8, 2.7, 1.7, concrete);
    part(0.765, 0.772, 4.6, 4.6, 0x6b6d6c);
    for (let k = 0; k < 5; k++) part(0.8 + k * 0.04, 0.84 + k * 0.04, 1.3 - k * 0.1, 1.25 - k * 0.1, k % 2 ? 0xf1f0ec : 0xc4473a);
  }
  return group;
}

export function createStreetProps(map: Regensburg, source: SurroundingsSource): TileLayer {
  if (!source.fronts) return () => {};
  const plan = createPropPlan(map, source.fronts, source.buildings);
  const plain = new T.MeshLambertMaterial();
  const glass = new T.MeshLambertMaterial({ transparent: true, opacity: 0.35, depthWrite: false });
  const shapes = { cube, round, cone, dome, glass: cube };
  let near: ReturnType<typeof parkedCar> | undefined, far: ReturnType<typeof plainCar> | undefined;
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
    for (const name of ["cube", "round", "cone", "dome", "glass"] as const) {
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
    near ??= parkedCar();
    far ??= plainCar();
    const bunches: ParkedCar[][] = [];
    for (const car of cars) {
      const last = bunches.at(-1);
      const beside = last && Math.hypot(car.p[0] - last.at(-1)!.p[0], car.p[1] - last.at(-1)!.p[1]) < 12;
      if (beside && last.length < bunch) last.push(car);
      else bunches.push([car]);
    }
    for (const some of bunches) {
      const lod = new T.LOD();
      const middle = some[Math.floor(some.length / 2)]!;
      lod.position.set(middle.p[0] - ox, middle.y, middle.p[1] - oz);
      const fleet = (car: { painted: T.BufferGeometry; fixed: T.BufferGeometry }) => {
        const [body, rest] = [new T.InstancedMesh(car.painted, lacquer, some.length), new T.InstancedMesh(car.fixed, trim, some.length)];
        some.forEach(({ p, y, yaw, tone }, k) => {
          matrix.compose(new T.Vector3(p[0] - middle.p[0], y - middle.y, p[1] - middle.p[1]), turn.setFromAxisAngle(up, -yaw), one);
          body.setMatrixAt(k, matrix);
          rest.setMatrixAt(k, matrix);
          body.setColorAt(k, colour.set(paints[Math.floor(tone * paints.length)]!));
        });
        body.castShadow = rest.castShadow = body.receiveShadow = rest.receiveShadow = true;
        return new T.Group().add(body, rest);
      };
      lod.addLevel(fleet(near), 0);
      lod.addLevel(fleet(far), 42, 0.08);
      group.add(lod);
    }
  };
}
