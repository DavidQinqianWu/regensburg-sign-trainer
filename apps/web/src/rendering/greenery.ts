import * as T from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import type { Point } from "#core/data/roads.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import { createGreeneryPlan, treeShapes, type Tree, type TreeShape, type WallPiece } from "#core/regensburg/greenery.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { createFences, isFence } from "./fences.ts";
import type { TileLayer } from "./tileLayer.ts";

// A clump of leaves: centre, radius and how much it is squashed.
type Clump = { at: [number, number, number]; r: number; tall: number; detail: number };
const bark = new T.Color(0xa39685);
const leaves: Record<TreeShape, number> = { round: 0x9cc25e, tall: 0x8fb95c, conifer: 0x5f8f64, simple: 0x7fa856, bush: 0x93ba5a, shrub: 0x7fa856 };
// Trees may be lopped high up. The rest of the trunk waits below the ground.
const root = -1.3;

function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

// One tree of height 1 whose crown fits the proportions in treeShapes.
function treeGeometry(shape: TreeShape, seed: number) {
  const { clear, radius } = treeShapes[shape];
  const next = random(seed);
  const position: number[] = [],
    normal: number[] = [],
    color: number[] = [],
    index: number[] = [];
  const leaf = new T.Color(leaves[shape]);
  const crown = 1 - clear;
  const middle = new T.Vector3(0, clear + crown * 0.42, 0);
  const v = new T.Vector3(),
    n = new T.Vector3(),
    out = new T.Vector3();
  function add(clumps: Clump[]) {
    for (const c of clumps) {
      const ball = new T.IcosahedronGeometry(1, c.detail);
      ball.deleteAttribute("uv");
      ball.deleteAttribute("normal");
      const g = mergeVertices(ball, 1e-3);
      const p = g.getAttribute("position") as T.BufferAttribute;
      const from = position.length / 3;
      const spin = next() * 6;
      for (let k = 0; k < p.count; k++) {
        v.fromBufferAttribute(p, k).applyAxisAngle(T.Object3D.DEFAULT_UP, spin);
        n.copy(v);
        // Uneven enough that no crown looks like a ball.
        const bump = 0.8 + 0.26 * next();
        v.multiplyScalar(c.r * bump);
        v.y *= c.tall * (n.y < 0 ? 0.8 : 1);
        v.x += c.at[0];
        v.y += c.at[1];
        v.z += c.at[2];
        // Keep to the agreed outline, without cutting it off sharply.
        const wide = Math.hypot(v.x, v.z),
          most = radius * (0.86 + 0.14 * next());
        if (wide > most) {
          v.x *= most / wide;
          v.z *= most / wide;
        }
        v.y = T.MathUtils.clamp(v.y, clear + 0.07 * next(), 1);
        out.copy(v).sub(middle);
        out.y *= (2 * radius) / crown;
        const reach = T.MathUtils.clamp(out.length() / radius, 0, 1);
        // Lit like one soft mass, with the clumps still showing.
        n.lerp(out.normalize(), 0.45).normalize();
        const up = (v.y - clear) / crown;
        // Dark below and in the gaps between the clumps.
        const shade = (0.42 + 0.62 * T.MathUtils.smoothstep(up, 0, 0.75)) * (0.62 + 0.38 * reach) * (0.92 + bump * 0.12);
        position.push(v.x, v.y, v.z);
        normal.push(n.x, n.y, n.z);
        color.push(leaf.r * shade, leaf.g * shade, leaf.b * shade * 0.95);
      }
      const order = g.getIndex()!;
      for (let k = 0; k < order.count; k++) index.push(from + order.getX(k));
    }
  }
  function trunk(sides: number, thick: number, top: number) {
    const from = position.length / 3;
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * 2 * Math.PI;
      for (const [y, r, shade] of [[root, thick * 1.25, 0.95], [top, thick * 0.6, 0.55]] as const) {
        position.push(Math.cos(a) * r, y, Math.sin(a) * r);
        normal.push(Math.cos(a), 0, Math.sin(a));
        color.push(bark.r * shade, bark.g * shade, bark.b * shade);
      }
      if (k < sides) index.push(from + k * 2, from + k * 2 + 1, from + k * 2 + 2, from + k * 2 + 2, from + k * 2 + 1, from + k * 2 + 3);
    }
  }
  const ring = (count: number, y: number, away: number, r: number, tall: number, turn = 0): Clump[] =>
    Array.from({ length: count }, (_, k) => {
      const a = turn + ((k + 0.3 * next()) / count) * 2 * Math.PI;
      return { at: [Math.cos(a) * away, y + (next() - 0.5) * 0.07, Math.sin(a) * away], r: r * (0.92 + 0.16 * next()), tall, detail: 0 };
    });
  if (shape === "round") {
    trunk(5, 0.0135, clear + 0.25);
    add([...ring(3, clear + 0.27, 0.15, 0.215, 1), { at: [0.02, 0.76, -0.02], r: 0.25, tall: 0.95, detail: 0 }, { at: [-0.05, 0.56, 0.05], r: 0.27, tall: 1, detail: 0 }]);
  } else if (shape === "tall") {
    trunk(5, 0.0115, clear + 0.25);
    add([...ring(3, clear + 0.19, 0.1, 0.16, 1.1), { at: [0.03, 0.72, 0.02], r: 0.2, tall: 1.1, detail: 0 }, { at: [-0.02, 0.87, -0.02], r: 0.145, tall: 1, detail: 0 }]);
  } else if (shape === "conifer") {
    trunk(5, 0.014, clear + 0.1);
    // Ragged skirts, each darker where the one above covers it.
    const tiers = 4,
      sides = 9;
    for (let t = 0; t < tiers; t++) {
      const y = clear + (crown * t) / (tiers + 0.35),
        r = radius * (1 - t / (tiers + 0.55)),
        tip = t === tiers - 1 ? 1 : y + crown * 0.46;
      const from = position.length / 3;
      for (let k = 0; k < sides; k++) {
        const a = ((k + t * 0.5) / sides) * 2 * Math.PI;
        const wide = r * (k % 2 ? 0.78 : 1) * (0.9 + 0.1 * next());
        position.push(Math.cos(a) * wide, y + (k % 2 ? 0.02 : 0), Math.sin(a) * wide, 0, tip, 0);
        normal.push(Math.cos(a) * 0.85, 0.5, Math.sin(a) * 0.85, Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6);
        const low = 0.85 + t * 0.1;
        color.push(leaf.r * low, leaf.g * low, leaf.b * low, leaf.r * 0.5, leaf.g * 0.5, leaf.b * 0.5);
        if (t === tiers - 1) color.splice(-3, 3, leaf.r * 1.2, leaf.g * 1.2, leaf.b * 1.2);
        const o = (k + 1) % sides;
        index.push(from + k * 2, from + k * 2 + 1, from + o * 2);
      }
      const hub = position.length / 3;
      position.push(0, y + 0.06, 0);
      normal.push(0, -1, 0);
      color.push(leaf.r * 0.3, leaf.g * 0.3, leaf.b * 0.3);
      if (t === 0) for (let k = 0; k < sides; k++) index.push(hub, from + k * 2, from + ((k + 1) % sides) * 2);
    }
  } else if (shape === "bush") {
    add([...ring(3, 0.38, 0.22, 0.33, 1.15), { at: [0.02, 0.62, 0], r: 0.36, tall: 1.05, detail: 0 }]);
  } else if (shape === "shrub") {
    add([{ at: [0.02, 0.42, 0], r: 0.5, tall: 1.15, detail: 0 }]);
  } else {
    trunk(3, 0.014, clear + 0.15);
    add([{ at: [0.03, 0.5, 0.02], r: 0.29, tall: 1.15, detail: 0 }, { at: [-0.04, 0.77, -0.03], r: 0.23, tall: 1.1, detail: 0 }]);
  }
  const shared = new T.BufferGeometry();
  shared.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  shared.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  shared.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  shared.setIndex(index);
  // Lay the flecks flat on every face. Shared corners would stretch them.
  const g = shared.toNonIndexed();
  const p = g.getAttribute("position") as T.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  const [a, b, c, side, up] = Array.from({ length: 5 }, () => new T.Vector3()) as [T.Vector3, T.Vector3, T.Vector3, T.Vector3, T.Vector3];
  for (let k = 0; k < p.count; k += 3) {
    [a, b, c].forEach((q, m) => q.fromBufferAttribute(p, k + m));
    side.subVectors(b, a).normalize();
    up.subVectors(c, a);
    up.addScaledVector(side, -up.dot(side)).normalize();
    [a, b, c].forEach((q, m) => uv.set([q.dot(side) * 2.4 + k * 0.137, q.dot(up) * 2.4 + k * 0.071], (k + m) * 2));
  }
  g.setAttribute("uv", new T.BufferAttribute(uv, 2));
  return g;
}

// Close up a crown is made of leafy twigs around a dark core. Each twig is a
// flat card with holes, lit like the part of the crown that it belongs to.
function leafyGeometry(shape: "round" | "tall" | "bush" | "simple", seed: number) {
  const { clear, radius } = treeShapes[shape];
  const next = random(seed);
  const position: number[] = [],
    normal: number[] = [],
    color: number[] = [],
    uv: number[] = [];
  const crown = 1 - clear;
  const leaf = new T.Color(leaves[shape]);
  const middle = new T.Vector3(0, clear + crown * 0.45, 0);
  const [v, n, side, up, out] = Array.from({ length: 5 }, () => new T.Vector3()) as [T.Vector3, T.Vector3, T.Vector3, T.Vector3, T.Vector3];
  const vertex = (p: T.Vector3, m: T.Vector3, shade: number, tone: T.Color, s: number, t: number) => {
    position.push(p.x, p.y, p.z);
    normal.push(m.x, m.y, m.z);
    color.push(tone.r * shade, tone.g * shade, tone.b * shade);
    uv.push(s, t);
  };
  // Lower left of the picture is solid, for wood and the core.
  const solid = 0.02;
  function limb(a: T.Vector3, b: T.Vector3, ra: number, rb: number, sides: number, dark: number) {
    const axis = new T.Vector3().subVectors(b, a).normalize();
    const p = new T.Vector3(1, 0, 0.3).cross(axis).normalize(),
      q = new T.Vector3().crossVectors(axis, p);
    const at = (k: number, end: boolean) => {
      const t = (k / sides) * 2 * Math.PI;
      n.copy(p).multiplyScalar(Math.cos(t)).addScaledVector(q, Math.sin(t));
      v.copy(end ? b : a).addScaledVector(n, end ? rb : ra);
      vertex(v, n, (end ? 0.6 : 0.95) * dark, bark, solid, solid);
    };
    for (let k = 0; k < sides; k++) at(k, false), at(k + 1, false), at(k, true), at(k, true), at(k + 1, false), at(k + 1, true);
  }
  const low = shape === "bush",
    // Two clumps of large twigs, for the many trees behind the first row.
    sparse = shape === "simple";
  const thick = shape === "round" ? 0.0135 : 0.0115;
  const fork = new T.Vector3(0.004, clear + crown * 0.16, 0);
  if (!low) limb(new T.Vector3(0, root, 0), fork, thick * 1.15, thick * 0.75, sparse ? 3 : 7, 1);
  const lobes: { at: T.Vector3; r: number }[] = [];
  const count = shape === "round" ? 6 : low ? 4 : sparse ? 0 : 5;
  for (let k = 0; k < count; k++) {
    const a = ((k + 0.5 * next()) / count) * 2 * Math.PI;
    const away = radius * (0.42 + 0.16 * next());
    lobes.push({ at: new T.Vector3(Math.cos(a) * away, clear + crown * (low ? 0.24 + 0.2 * next() : 0.26 + 0.3 * next()), Math.sin(a) * away), r: radius * ((low ? 0.52 : 0.44) + 0.1 * next()) });
  }
  if (low) lobes.push({ at: new T.Vector3(0.02, 0.6, -0.02), r: radius * 0.62 });
  else if (sparse) lobes.push({ at: new T.Vector3(0.03, clear + crown * 0.64, -0.03), r: radius * 0.8 }, { at: new T.Vector3(-0.03, clear + crown * 0.34, 0.03), r: radius * 0.92 });
  else lobes.push({ at: new T.Vector3(0.02, clear + crown * 0.68, -0.02), r: radius * 0.56 }, { at: new T.Vector3(-0.02, clear + crown * 0.42, 0.02), r: radius * 0.62 });
  for (const { at } of low || sparse ? [] : lobes) limb(fork, at, thick * 0.55, thick * 0.12, 4, 0.8);
  const stretch = Math.min(1.35, crown / (2 * radius));
  const cards = shape === "round" ? 17 : low || sparse ? 13 : 15;
  for (const lobe of lobes) {
    for (let k = 0; k < cards; k++) {
      // Evenly spread directions on a sphere, slightly shaken.
      const y = 1 - (2 * (k + 0.5)) / cards,
        a = k * 2.399963 + next() * 0.7;
      const flat = Math.sqrt(1 - y * y);
      out.set(Math.cos(a) * flat, y, Math.sin(a) * flat);
      const reach = lobe.r * (0.66 + 0.3 * next());
      v.copy(out).multiplyScalar(reach);
      v.y *= stretch;
      v.add(lobe.at);
      const size = radius * ((low ? 0.36 : sparse ? 0.46 : 0.27) + 0.12 * next());
      const wide = Math.hypot(v.x, v.z);
      if (wide > radius - size * 0.5) v.multiply(new T.Vector3((radius - size * 0.5) / wide, 1, (radius - size * 0.5) / wide));
      v.y = T.MathUtils.clamp(v.y, clear + size * (low ? 0.2 : 0.45), 1 - size * 0.6);
      const centre = v.clone();
      n.copy(centre).sub(middle);
      n.y *= (2 * radius) / crown;
      const depth = T.MathUtils.clamp(n.length() / radius, 0, 1);
      n.normalize().lerp(out, 0.35).normalize();
      // Turn the card roughly outwards, so that few are seen edge-on.
      const face = out.clone().add(new T.Vector3(next() - 0.5, next() - 0.5, next() - 0.5).multiplyScalar(1.5)).normalize();
      side.set(next() - 0.5, next() - 0.5, next() - 0.5).cross(face).normalize();
      up.crossVectors(face, side);
      const high = (centre.y - clear) / crown;
      const shade = (0.38 + 0.72 * T.MathUtils.smoothstep(high, -0.1, 0.8)) * (0.5 + 0.5 * depth) * (0.85 + 0.3 * next());
      const tone = leaf.clone().offsetHSL((next() - 0.5) * 0.03, 0, 0);
      const corner = (s: number, t: number) => {
        v.copy(centre).addScaledVector(side, s * size).addScaledVector(up, t * size);
        vertex(v, n, shade * (t > 0 ? 1.08 : 0.9), tone, 0.52 + s * 0.46, 0.52 + t * 0.46);
      };
      corner(-1, -1), corner(1, -1), corner(1, 1), corner(1, 1), corner(-1, 1), corner(-1, -1);
    }
    // The core closes the gaps with deep shade.
    const core = new T.IcosahedronGeometry(lobe.r * 0.62, 0).getAttribute("position");
    for (let k = 0; k < core.count; k++) {
      v.fromBufferAttribute(core, k);
      n.copy(v).normalize();
      v.y *= stretch;
      v.add(lobe.at);
      vertex(v, n, 0.3, leaf, solid, solid);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  return g;
}

// The same for spruces: drooping boughs in rings around a dark cone.
function coniferGeometry(seed: number) {
  const { clear, radius } = treeShapes.conifer;
  const next = random(seed);
  const plain = treeGeometry("conifer", seed);
  const [position, normal, color, uv] = ["position", "normal", "color", "uv"].map((name) => [...plain.getAttribute(name).array]) as [number[], number[], number[], number[]];
  // The skirts shrink into the shade behind the boughs, the trunk stays.
  for (let k = 0; k < position.length; k += 3) {
    uv[(k / 3) * 2] = uv[(k / 3) * 2 + 1] = 0.02;
    if (Math.hypot(position[k]!, position[k + 2]!) < 0.02 && position[k + 1]! < clear + 0.12) continue;
    for (const c of [0, 2]) position[k + c]! *= 0.72;
    for (const c of [0, 1, 2]) color[k + c]! *= 0.4;
  }
  const leaf = new T.Color(leaves.conifer);
  const [v, out, side, up] = Array.from({ length: 4 }, () => new T.Vector3()) as [T.Vector3, T.Vector3, T.Vector3, T.Vector3];
  const rings = 8;
  for (let t = 0; t < rings; t++) {
    const share = (t + 0.25) / rings;
    const count = Math.round(4 + 9 * (1 - share));
    for (let k = 0; k < count; k++) {
      const a = ((k + 0.6 * next() + (t % 2) * 0.5) / count) * 2 * Math.PI;
      const size = radius * (0.2 + 0.24 * (1 - share)) * (0.85 + 0.3 * next());
      const away = Math.max(0, radius * (1 - share) * (0.8 + 0.2 * next()) - size * 0.6);
      const y = clear + (1 - clear) * share + 0.03 * next();
      out.set(Math.cos(a), 0, Math.sin(a));
      side.set(-out.z, 0.3 * (next() - 0.5), out.x);
      // Boughs hang down towards their ends.
      up.copy(out).multiplyScalar(0.75).setY(-0.65 - 0.3 * next()).normalize();
      const shade = (0.62 + 0.5 * share) * (0.8 + 0.35 * next());
      for (const [s, q] of [[-1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, -1]] as const) {
        v.copy(out).multiplyScalar(away).setY(Math.min(y, 1 - size)).addScaledVector(side, s * size).addScaledVector(up, q * size);
        position.push(v.x, v.y, v.z);
        normal.push(out.x * 0.8, 0.6, out.z * 0.8);
        const light = shade * (q > 0 ? 1.12 : 0.7);
        color.push(leaf.r * light, leaf.g * light, leaf.b * light);
        uv.push(0.52 + s * 0.46, 0.52 + q * 0.46);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  return g;
}

// Twigs that stand out of a hedge, for one piece of length, height and width 1.
function hedgeGeometry(seed: number) {
  const next = random(seed);
  const [position, normal, color, uv]: number[][] = [[], [], [], []];
  const leaf = new T.Color(sections.hedge!.colour);
  const [long, high, wide] = [3, 1.5, 0.9]; // The usual size, so that twigs keep their shape.
  const card = (x: number, y: number, z: number, out: T.Vector3) => {
    const size = 0.3 + 0.1 * next();
    const face = out.clone().add(new T.Vector3(next() - 0.5, next() - 0.5, next() - 0.5).multiplyScalar(1.3)).normalize();
    const side = new T.Vector3(next() - 0.5, next() - 0.5, next() - 0.5).cross(face).normalize();
    const up = new T.Vector3().crossVectors(face, side);
    const shade = (0.5 + 0.55 * y) * (0.85 + 0.3 * next());
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [1, 1], [-1, 1], [-1, -1]] as const) {
      const at = [x, y, z].map((v, c) => v + (side.getComponent(c) * s + up.getComponent(c) * t) * (size / [long, high, wide][c]!));
      position!.push(at[0]!, Math.max(0, at[1]!), at[2]!);
      normal!.push(out.x, out.y + 0.35, out.z);
      color!.push(leaf.r * shade, leaf.g * shade, leaf.b * shade);
      uv!.push(0.52 + s * 0.46, 0.52 + t * 0.46);
    }
  };
  for (const side of [-1, 1]) for (let row = 0; row < 2; row++) for (let k = 0; k < 6; k++) card((k + 0.2 + 0.6 * next()) / 6, 0.26 + 0.42 * row + 0.12 * next(), side * (0.42 - 0.06 * row), new T.Vector3(0, 0.15, side));
  for (let k = 0; k < 7; k++) card((k + 0.2 + 0.6 * next()) / 7, 0.94, (next() - 0.5) * 0.5, new T.Vector3(0, 1, 0));
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position!, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal!, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color!, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv!, 2));
  return g;
}

// A bunch of leaves on a clear background.
function twig() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  // Mipmaps blend with what is hidden, so it needs the colour of leaves.
  c.fillStyle = "rgba(150,150,140,0.004)";
  c.fillRect(0, 0, size, size);
  const next = random(9);
  for (let k = 0; k < 210; k++) {
    const a = next() * 6.283,
      away = size * 0.44 * Math.sqrt(next());
    const light = Math.floor(135 + 85 * (k / 210) + 35 * next());
    c.save();
    c.translate(size / 2 + Math.cos(a) * away, size / 2 + Math.sin(a) * away);
    c.rotate(a + (next() - 0.5) * 2.4);
    c.fillStyle = `rgb(${light},${light},${Math.floor(light * 0.88)})`;
    c.beginPath();
    const l = 11 + 7 * next();
    c.moveTo(-l, 0);
    c.quadraticCurveTo(-l * 0.1, -l * 0.62, l, 0);
    c.quadraticCurveTo(-l * 0.1, l * 0.62, -l, 0);
    c.fill();
    c.strokeStyle = `rgba(70,80,50,.35)`;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(-l, 0);
    c.lineTo(l * 0.8, 0);
    c.stroke();
    c.restore();
  }
  c.fillStyle = "#d8d8d8";
  c.fillRect(0, size - 14, 14, 14);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Light and dark flecks that read as foliage from a few metres away.
function foliage() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#c4c4c4";
  c.fillRect(0, 0, size, size);
  const next = random(5);
  for (let k = 0; k < 900; k++) {
    const light = Math.floor(120 + 135 * next());
    c.fillStyle = `rgba(${light},${light},${Math.floor(light * 0.92)},.6)`;
    const [x, y, r, turn] = [next() * size, next() * size, 2 + 3.4 * next(), next() * 3];
    for (const a of [-size, 0, size])
      for (const b of [-size, 0, size]) {
        c.beginPath();
        c.ellipse(x + a, y + b, r, r * 0.55, turn, 0, 7);
        c.fill();
      }
  }
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Plaster and concrete: soft stains and a fine grain.
function plasterwork() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  const next = random(5);
  c.fillStyle = "#f4f4f2";
  c.fillRect(0, 0, size, size);
  for (let k = 0; k < 90; k++) {
    const [x, y, r] = [next() * size, next() * size, 14 + 40 * next()];
    for (const a of [-size, 0, size])
      for (const b of [-size, 0, size]) {
        const spot = c.createRadialGradient(x + a, y + b, 0, x + a, y + b, r);
        spot.addColorStop(0, `rgba(90,86,78,${0.05 + 0.06 * next()})`);
        spot.addColorStop(1, "rgba(90,86,78,0)");
        c.fillStyle = spot;
        c.fillRect(x + a - r, y + b - r, 2 * r, 2 * r);
      }
  }
  for (let k = 0; k < 9000; k++) {
    c.fillStyle = `rgba(40,38,34,${0.05 + 0.07 * next()})`;
    c.fillRect(next() * size, next() * size, 1.5, 1.5);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Cross sections from the foot over the top to the other foot: distance from
// the middle, share of the height, and brightness.
const sections: Partial<Record<WallPiece["kind"], { colour: number; outline: [number, number, number][] }>> = {
  wall: { colour: 0xe2dccd, outline: [[-0.12, 0, 0.8], [-0.12, 0.93, 1], [-0.17, 0.93, 0.8], [-0.17, 1, 1.12], [0.17, 1, 1.12], [0.17, 0.93, 0.8], [0.12, 0.93, 1], [0.12, 0, 0.8]] },
  hedge: { colour: 0x86ad58, outline: [[-0.4, 0, 0.45], [-0.45, 0.55, 0.85], [-0.3, 1, 1.15], [0.3, 1, 1.15], [0.45, 0.55, 0.85], [0.4, 0, 0.45]] },
  city: { colour: 0xd8c9aa, outline: [[-0.7, 0, 0.75], [-0.6, 0.95, 1], [-0.7, 0.95, 0.8], [-0.7, 1, 1.1], [0.7, 1, 1.1], [0.7, 0.95, 0.8], [0.6, 0.95, 1], [0.7, 0, 0.75]] },
};
function wallGeometry(pieces: WallPiece[], ox: number, oz: number) {
  const position: number[] = [],
    color: number[] = [],
    uv: number[] = [];
  const tint = new T.Color();
  const across = (p: WallPiece): Point => {
    const length = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]) || 1;
    return [-(p.b[1] - p.a[1]) / length, (p.b[0] - p.a[0]) / length];
  };
  // Mitre the joints, so that bends stay closed.
  const joint = (p: Point, q: Point): Point => {
    const [x, z] = [p[0] + q[0], p[1] + q[1]];
    const scale = 2 / Math.max(0.8, x * x + z * z);
    return [x * scale, z * scale];
  };
  pieces.forEach((p, k) => {
    const { colour, outline } = sections[p.kind]!;
    if (p.colour) tint.set("#" + p.colour);
    else tint.set(colour);
    // The leaves of the texture darken a hedge, and photos show it as it is.
    if (p.colour && p.kind === "hedge") tint.multiplyScalar(1.9);
    const own = across(p);
    const start = p.first ? own : joint(across(pieces[k - 1]!), own),
      end = p.last ? own : joint(own, across(pieces[k + 1]!));
    const length = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
    const corner = ([side, up, light]: [number, number, number], far: boolean, dark = 1) => {
      const [at, n, y, h] = far ? [p.b, end, p.yb, p.hb] : [p.a, start, p.ya, p.ha];
      position.push(at[0] - ox + n[0] * side, up ? y + h * up : y - 0.5, at[1] - oz + n[1] * side);
      color.push(tint.r * light * dark, tint.g * light * dark, tint.b * light * dark);
      // Fine enough on masonry to look like plain weathered stone.
      const grain = p.kind === "hedge" ? 0.5 : 0.4;
      uv.push(((far ? length : 0) + side) * grain, (h * up + side) * grain);
    };
    for (let m = 1; m < outline.length; m++) {
      const [a, b] = [outline[m - 1]!, outline[m]!];
      corner(a, false), corner(a, true), corner(b, true);
      corner(b, true), corner(b, false), corner(a, false);
    }
    for (const far of [false, true]) {
      if (far ? !p.last : !p.first) continue;
      for (let m = 2; m < outline.length; m++)
        for (const o of far ? [outline[0]!, outline[m]!, outline[m - 1]!] : [outline[0]!, outline[m - 1]!, outline[m]!]) corner(o, far, 0.9);
    }
  });
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

export function createGreenery(map: Regensburg, source: SurroundingsSource): TileLayer {
  const plan = createGreeneryPlan(map, source);
  const texture = foliage();
  // Leaves in street photos are darker and duller than from above.
  const usualLeaf = new T.Color(0.74, 0.8, 0.74);
  const leafy = new T.MeshLambertMaterial({ vertexColors: true, map: texture, color: usualLeaf });
  const walls = new T.MeshLambertMaterial({ vertexColors: true, map: texture, color: usualLeaf, side: T.DoubleSide });
  const masonry = new T.MeshLambertMaterial({ vertexColors: true, map: plasterwork(), side: T.DoubleSide });
  const twigs = new T.MeshLambertMaterial({ vertexColors: true, map: twig(), color: usualLeaf, alphaTest: 0.42, side: T.DoubleSide });
  // Both sides of a card belong to the same part of the crown.
  twigs.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;");
  };
  const close: Partial<Record<TreeShape, T.BufferGeometry>> = { round: leafyGeometry("round", 3), tall: leafyGeometry("tall", 4), bush: leafyGeometry("bush", 6), simple: leafyGeometry("simple", 12), conifer: coniferGeometry(33) };
  const fringe = hedgeGeometry(8);
  const fences = createFences();
  const names = Object.keys(treeShapes) as TreeShape[];
  // Shared by all tiles, so a tile frees only its own instance data.
  const shapes = Object.fromEntries(names.map((name, k) => [name, treeGeometry(name, 31 + k)])) as Record<TreeShape, T.BufferGeometry>;
  // Fresh and yellowish at one end, dull and bluish at the other.
  const [warm, cool] = [new T.Color(1.32, 1.2, 0.92), new T.Color(0.84, 0.94, 1.02)];
  const tint = new T.Color();
  // Colours in the photo are those of leaves in the sun, seen from above. The
  // models are painted for a usual tree, so only the difference counts.
  const usual = new T.Color(0x64774c);
  const paint = (hex: string) => {
    tint.set("#" + hex);
    const part = (c: "r" | "g" | "b") => T.MathUtils.clamp(0.25 + (0.8 * tint[c]) / usual[c], 0.5, 1.6);
    return tint.setRGB(part("r"), part("g"), part("b"));
  };

  function stand(trees: Tree[], shape: TreeShape, ox: number, oz: number) {
    const m = new T.InstancedMesh(shapes[shape], leafy, trees.length);
    const matrices = m.instanceMatrix.array;
    const colours = new Float32Array(trees.length * 3);
    const box = new T.Box3();
    trees.forEach((t, k) => {
      const [x, z] = [t.p[0] - ox, t.p[1] - oz];
      const wide = t.radius / treeShapes[shape].radius;
      const [c, s] = [Math.cos(t.yaw) * wide, Math.sin(t.yaw) * wide];
      // Stretched so that the crown begins and ends where it should.
      const tall = (t.height - t.base) / (1 - treeShapes[shape].clear);
      matrices.set([c, 0, -s, 0, 0, tall, 0, 0, s, 0, c, 0, x, t.y + t.height - tall, z, 1], k * 16);
      (t.colour ? paint(t.colour) : tint.lerpColors(cool, warm, t.tone)).toArray(colours, k * 3);
      box.min.set(Math.min(box.min.x, x - t.radius), Math.min(box.min.y, t.y - 1.5), Math.min(box.min.z, z - t.radius));
      box.max.set(Math.max(box.max.x, x + t.radius), Math.max(box.max.y, t.y + t.height), Math.max(box.max.z, z + t.radius));
    });
    m.instanceColor = new T.InstancedBufferAttribute(colours, 3);
    // Known already, which saves going through every instance again.
    m.boundingBox = box;
    m.boundingSphere = box.getBoundingSphere(new T.Sphere());
    m.castShadow = shape !== "simple" && shape !== "shrub";
    m.receiveShadow = false;
    const leafyShape = close[shape];
    if (!leafyShape) return m;
    const near = new T.InstancedMesh(leafyShape, twigs, 0);
    near.count = trees.length;
    near.instanceMatrix = m.instanceMatrix;
    near.instanceColor = m.instanceColor;
    near.boundingBox = m.boundingBox;
    near.boundingSphere = m.boundingSphere;
    near.castShadow = m.castShadow;
    // Judged from the middle of the tile.
    const lod = new T.LOD();
    lod.position.set(tileSize / 2, box.min.y, tileSize / 2);
    for (const part of [near, m]) part.position.copy(lod.position).negate();
    lod.addLevel(near, 0);
    // There are many bushes, and they are small.
    lod.addLevel(m, shape === "bush" || shape === "simple" ? 150 : 230, 0.05);
    return lod;
  }

  // Loose twigs around the plain body of the hedges, only close to the car.
  function sprout(hedges: WallPiece[], ox: number, oz: number) {
    const m = new T.InstancedMesh(fringe, twigs, hedges.length);
    hedges.forEach((w, k) => {
      const [dx, dz] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
      const across = 0.95 / (Math.hypot(dx, dz) || 1);
      m.instanceMatrix.array.set([dx, w.yb - w.ya, dz, 0, 0, (w.ha + w.hb) / 2, 0, 0, -dz * across, 0, dx * across, 0, w.a[0] - ox, w.ya, w.a[1] - oz, 1], k * 16);
    });
    m.computeBoundingSphere();
    m.receiveShadow = true;
    const lod = new T.LOD();
    lod.position.set(tileSize / 2, hedges[0]!.ya, tileSize / 2);
    m.position.copy(lod.position).negate();
    lod.addLevel(m, 0);
    lod.addLevel(new T.Object3D(), 170, 0.05);
    return lod;
  }

  return (group, i, j) => {
    const [ox, oz] = [i * tileSize, j * tileSize];
    const tile = plan.build(i, j);
    for (const shape of names) {
      const trees = tile.trees.filter((t) => t.shape === shape);
      if (trees.length) group.add(stand(trees, shape, ox, oz));
    }
    const thin = tile.walls.filter(isFence),
      solid = tile.walls.filter((w) => !isFence(w));
    if (thin.length) group.add(fences(thin, ox, oz));
    for (const [pieces, material] of [[solid.filter((w) => w.kind === "hedge"), walls], [solid.filter((w) => w.kind !== "hedge"), masonry]] as const) {
      if (!pieces.length) continue;
      const m = new T.Mesh(wallGeometry([...pieces], ox, oz), material);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    const hedges = tile.walls.filter((w) => w.kind === "hedge");
    if (hedges.length) group.add(sprout(hedges, ox, oz));
  };
}
