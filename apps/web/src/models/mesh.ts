import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type Point = [number, number, number];
export type Surface = (u: number, v: number) => Point;
export const mix = T.MathUtils.lerp;
export const pi = Math.PI;
export const sides = [-1, 1] as const;

// A small local HDR environment. Strips above the horizon pick out changes
// in panel curvature even on streets that have no buildings to reflect.
export function reflections() {
  const w = 512,
    h = w / 2;
  const data = new Uint16Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const az = (2 * pi * x) / w,
        el = (y / h - 0.5) * pi;
      const horizon = el + 0.085 * Math.cos(3 * az);
      const strip = (from: number, to: number) =>
        Number(horizon > from && horizon < to);
      const sky = 0.36 + 0.31 * Math.sin(el) + 0.27 * Math.cos(az * 3);
      const light = el < 0 ? 0.065 + 0.15 * Math.abs(el) : sky;
      const panels =
        strip(0.08, 0.38) * (0.67 + 0.56 * Math.sin(az * 4)) +
        strip(0.43, 0.5) * 2.1 +
        strip(0.58, 1.04) * (Math.sin(az * 5) > 0.15 ? 2.45 : 0) +
        strip(-0.56, -0.39) * (0.45 + 0.4 * Math.cos(az * 3)) +
        strip(-0.13, 0.53) * (Math.cos(az * 7) > 0.973 ? 2 : 0);
      const i = 4 * (y * w + x);
      data[i] = T.DataUtils.toHalfFloat(light * 0.94 + panels);
      data[i + 1] = T.DataUtils.toHalfFloat(light + panels);
      data[i + 2] = T.DataUtils.toHalfFloat(light * 1.12 + panels);
      data[i + 3] = T.DataUtils.toHalfFloat(1);
    }
  const map = new T.DataTexture(data, w, h, T.RGBAFormat, T.HalfFloatType);
  map.mapping = T.EquirectangularReflectionMapping;
  map.needsUpdate = true;
  return map;
}

export function createCoachwork(closeUp: boolean) {
  const env = reflections();
  const finish = (
    color: number,
    metalness: number,
    roughness: number,
    envMapIntensity = 1,
  ) =>
    new T.MeshStandardMaterial({
      color,
      metalness,
      roughness,
      envMap: env,
      envMapIntensity,
      side: T.DoubleSide,
    });
  const light = (color: number) =>
    new T.MeshBasicMaterial({ color, side: T.DoubleSide });
  const paint = finish(0xb1b3b4, 0.65, 0.245, 0.84);
  const chrome = finish(0xe4e9ed, 0.96, 0.16);
  const trim = finish(0x282b30, 0.12, 0.58, 0.52);
  const rubber = finish(0x0c0e12, 0.06, 0.86, 0.29);
  const black = finish(0x13181f, 0.46, 0.22, 0.52);
  const steel = finish(0x525862, 0.8, 0.29, 0.85);
  const blue = finish(0x028cda, 0.46, 0.22, 1.16);
  const glass = finish(0x0d1826, 0.28, 0.13, 0.69);
  glass.transparent = true;
  glass.opacity = 0.73;
  glass.depthWrite = false;
  glass.forceSinglePass = true;
  const lens = finish(0x8e0016, 0.35, 0.21, 0.53);
  const drl = light(0xeaffff),
    red = light(0xf30c24),
    reverse = light(0xf1fbff),
    brake = light(0x8f0511);
  const indicators = [light(0xffa500), light(0xffa500)];
  return {
    env,
    paint,
    chrome,
    trim,
    rubber,
    black,
    steel,
    blue,
    glass,
    lens,
    drl,
    red,
    reverse,
    brake,
    indicators,
    ...createParts(closeUp),
  };
}
export function createParts(closeUp: boolean) {
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  function add(mat: T.Material, g: T.BufferGeometry) {
    if (!g.index)
      g.setIndex(
        Array.from({ length: g.attributes.position!.count }, (_, i) => i),
      );
    if (!g.attributes.normal) g.computeVertexNormals();
    g.deleteAttribute("uv");
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat)!.push(g);
  }

  // Map a rectangular grid onto a curved panel. Each boundary can be
  // sampled again to fit the adjoining panel, seals and lighting.
  function patch(mat: T.Material, nu: number, nv: number, point: Surface) {
    // The chase camera sees a car only a few hundred pixels wide. Retain
    // short edges and seams while sampling broad surfaces less densely.
    if (!closeUp) {
      if (nu > 6) nu = Math.ceil(nu / 2);
      if (nv > 6) nv = Math.ceil(nv / 2);
    }
    const vertices: number[] = [],
      indices: number[] = [];
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        vertices.push(...point(i / nu, j / nv));
        if (i < nu && j < nv) {
          const a = j * (nu + 1) + i,
            b = a + nu + 1;
          indices.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    geo.setIndex(indices);
    add(mat, geo);
  }

  function line(mat: T.Material, r: number, points: Point[], closed = false) {
    const curve = new T.CatmullRomCurve3(
      points.map((p) => new T.Vector3(...p)),
      closed,
    );
    add(
      mat,
      new T.TubeGeometry(
        curve,
        Math.max(6, points.length * (closeUp ? 2 : 1)),
        r,
        closeUp && r > 0.007 ? 8 : 5,
        closed,
      ),
    );
  }

  function box(
    mat: T.Material,
    center: Point,
    size: Point,
    r = 0.01,
    angles: Point = [0, 0, 0],
  ) {
    const g =
      r && Math.max(...size) > 0.031
        ? new RoundedBoxGeometry(...size, closeUp ? 2 : 1, r)
        : new T.BoxGeometry(...size);
    add(
      mat,
      g
        .rotateX(angles[0])
        .rotateY(angles[1])
        .rotateZ(angles[2])
        .translate(...center),
    );
  }

  function oval(mat: T.Material, center: Point, radii: Point, tilt = 0) {
    add(
      mat,
      new T.SphereGeometry(1, closeUp ? 24 : 12, closeUp ? 12 : 6)
        .scale(...radii)
        .rotateX(tilt)
        .translate(...center),
    );
  }

  function mount(group: T.Group) {
    for (const [mat, geometries] of batches) {
      const combined = mergeGeometries(geometries);
      group.add(new T.Mesh(combined, mat));
    }
    batches.clear();
  }

  return { add, patch, line, box, oval, mount };
}

export type Coachwork = ReturnType<typeof createCoachwork>;

export function samples(n: number, fn: (t: number) => Point): Point[] {
  return Array.from({ length: n + 1 }, (_, i) => fn(i / n));
}

export function profile(
  x: number,
  points: ReadonlyArray<readonly [number, number]>,
) {
  for (let i = 1; i < points.length; i++) {
    const [b, y] = points[i]!,
      [a, z] = points[i - 1]!;
    if (x <= b) return mix(z, y, Math.max(0, (x - a) / (b - a)));
  }
  return points.at(-1)![1];
}
