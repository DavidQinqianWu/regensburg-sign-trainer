import * as T from "three";
import { roadWidth } from "#core/algorithms/roads/lanes.ts";
import type { Network } from "#core/algorithms/roads/network.ts";
import type { Point } from "#core/data/roads.ts";

type Vertex = [number, number, number];
type Passage = { center: Point; length: number; clearance: number };

// Local x runs along the bridge, z along the through road. One indexed mesh
// for the structure, one translucent layer between the asphalt and its paint.
export function practiceBridge(net: Network, passage: Passage) {
  const group = new T.Group();
  const {
    center: [x, z],
    length,
    clearance,
  } = passage;
  const road = net.nearest(passage.center).way!;
  const edge = roadWidth(road) / 2;
  const half = length / 2;
  const foot = edge + 2.4; // two metres of pavement and a shoulder
  const base = -0.16;
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  function quad(
    a: Vertex,
    b: Vertex,
    c: Vertex,
    d: Vertex | null,
    color: number,
    end = color,
  ) {
    const n = positions.length / 3;
    const tint = new T.Color(color);
    for (const point of [a, b, c, d]) {
      if (!point) continue;
      const [u, h, v] = point;
      positions.push(x + u, net.height([x + u, z + v]) + h, z + v);
      if (point === c) tint.set(end);
      colors.push(
        Math.round(tint.r * 255),
        Math.round(tint.g * 255),
        Math.round(tint.b * 255),
      );
    }
    indices.push(n, n + 1, n + 2);
    if (d) indices.push(n, n + 2, n + 3);
  }
  function batch(material: T.MeshBasicMaterial) {
    const geo = new T.BufferGeometry();
    geo.setIndex(indices);
    geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute("color", new T.Uint8BufferAttribute(colors, 3, true));
    group.add(new T.Mesh(geo, material));
    positions.length = colors.length = indices.length = 0;
  }
  // Fade the barrel toward both openings without lights or shadow maps.
  function lining([a, b]: Point, [c, d]: Point) {
    const lit = 0xb9ac98,
      shade = 0x5d5a58;
    for (const side of [-1, 1]) {
      const near = side * half,
        inner = near * 0.55;
      quad(
        [a, b, near],
        [c, d, near],
        [c, d, inner],
        [a, b, inner],
        lit,
        shade,
      );
      quad([a, b, inner], [c, d, inner], [c, d, 0], [a, b, 0], shade);
    }
  }

  // Set the minimum height at both carriageway edges, not at the crown.
  // Allow for the sagitta of each straight chord in the circular arch.
  const radius = foot + 2.6;
  const angle = Math.asin(foot / radius);
  const count = 21;
  const origin =
    clearance -
    Math.sqrt(radius * radius - edge * edge) +
    radius * (1 - Math.cos(angle / count)) +
    0.004;
  const deck = origin + radius + 1.18;
  const arch = (i: number): Point => {
    const t = ((2 * i) / count - 1) * angle;
    return [radius * Math.sin(t), origin + radius * Math.cos(t)];
  };
  const spring = arch(0)[1];
  const pier = foot + 2.9;
  for (let i = 0; i < count; i++) lining(arch(i), arch(i + 1));
  for (const side of [-1, 1]) {
    const u = side * foot;
    lining([u, base], [u, spring]);
  }
  const stone = 0xb8a894,
    coping = 0xe0d4bd,
    iron = 0x3e494b;
  quad(
    [-pier, deck, -half],
    [pier, deck, -half],
    [pier, deck, half],
    [-pier, deck, half],
    0x89837b,
  );
  for (const side of [-1, 1]) {
    const v = side * half;
    for (let i = 0; i < count; i++) {
      const [a, b] = arch(i),
        [c, d] = arch(i + 1);
      quad([a, b, v], [c, d, v], [c, deck, v], [a, deck, v], 0x8b7f70, stone);
      // Slight joints between pale wedge stones and a taller central key.
      const rise = i === (count - 1) / 2 ? 0.78 : 0.54;
      const block = (n: number, outer: boolean): Vertex => {
        const [u, h] = arch(n);
        return outer
          ? [
              u * (1 + 0.6 / foot),
              h + rise * (1 - (u / foot) ** 2),
              v + side * 0.04,
            ]
          : [u, h, v + side * 0.04];
      };
      const l = i + 0.023,
        r = i + 0.977;
      quad(
        block(l, false),
        block(r, false),
        block(r, true),
        block(l, true),
        i % 2 ? 0xcebea6 : coping,
      );
    }
    function band(
      a: number,
      b: number,
      h: number,
      k: number,
      width: number,
      color: number,
    ) {
      quad([a, h, v], [b, k, v], [b, k + width, v], [a, h + width, v], color);
    }
    // A continuous coping, open ironwork and posts follow both ramps.
    function rail(a: number, b: number, h: number, k: number) {
      band(a, b, h, k, 0.16, coping);
      for (const lift of [0.61, 1.08])
        band(a, b, h + lift, k + lift, 0.075, iron);
      const posts = Math.ceil(Math.abs(b - a) / 2.2);
      for (let j = 0; j <= posts; j++) {
        const u = a + ((b - a) * j) / posts,
          y = h + ((k - h) * j) / posts;
        band(u - 0.045, u + 0.045, y + 0.16, y + 0.16, 0.99, iron);
      }
    }
    rail(-pier, pier, deck, deck);
    for (const direction of [-1, 1]) {
      const a = direction * foot,
        b = direction * pier,
        end = direction * 50;
      quad(
        [a, base, v],
        [b, base, v],
        [b, deck, v],
        [a, deck, v],
        0x998a79,
        stone,
      );
      for (let i = 0; i < 5; i++) {
        const y = base + ((spring - base) * i) / 5,
          top = y + (spring - base) / 5 - 0.025;
        const face = v + side * 0.04,
          u = a + direction * 0.6;
        quad(
          [a, y, face],
          [u, y, face],
          [u, top, face],
          [a, top, face],
          i % 2 ? 0xcebea6 : coping,
        );
      }
      // The abutment tapers all the way to grade, with no free end.
      quad([b, base, v], [end, base, v], [b, deck, v], null, 0x948878, stone);
      quad(
        [b, deck, v],
        [end, base, v],
        [end, base, 0],
        [b, deck, 0],
        0x89837b,
      );
      rail(b, end, deck, base);
    }
  }
  batch(new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));

  // Multiplication by white leaves both mouths bright. Keep these surfaces
  // below the 2 cm lane stripe and just above the 12 cm pavement.
  function shadow(left: number, right: number, h: number) {
    for (const side of [-1, 1]) {
      const v = side * half;
      quad(
        [left, h, v],
        [right, h, v],
        [right, h, v * 0.65],
        [left, h, v * 0.65],
        0xffffff,
        0xb5b7bc,
      );
      quad(
        [left, h, v * 0.65],
        [right, h, v * 0.65],
        [right, h, 0],
        [left, h, 0],
        0xb5b7bc,
      );
    }
  }
  shadow(-edge, edge, 0.01);
  shadow(-edge - 2, -edge, 0.13);
  shadow(edge, edge + 2, 0.13);
  batch(
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      premultipliedAlpha: true,
      blending: T.MultiplyBlending,
      fog: false,
      side: T.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
    }),
  );
  return group;
}
