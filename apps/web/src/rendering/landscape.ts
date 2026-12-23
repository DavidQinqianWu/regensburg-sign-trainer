import * as T from "three";
import type { Regensburg } from "#core/regensburg/city.ts";
import { createLandUse, type AreaKind, type LandscapeSource } from "#core/regensburg/landscape.ts";
import { armsOf, createLandscapePlan, heights, type Board, type Thing, type TownPlate } from "#core/regensburg/landscapePlan.ts";
import { tileSize } from "#core/regensburg/roadMesh.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { Point } from "#core/data/roads.ts";
import type { TileLayer } from "./tileLayer.ts";

// Signposts, barriers, power lines, masts, railway tracks and streams along
// the road to Bad Abbach. A tile costs one draw call for all boxes, and one
// more for each of these that it holds: lettering, tracks, streams, cables,
// lattice towers, round columns.
const face = '"DIN Alternate", Bahnschrift, "Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", Arial, "Liberation Sans", sans-serif';

const tones: Record<AreaKind, number[]> = {
  field: [], // Many plots with one outline. The caller colours them.
  meadow: [0x7f9a52, 0x869c57, 0x789350],
  lawn: [0x769650, 0x7c9a55],
  orchard: [0x7a9250],
  forest: [0x5c6b3f, 0x586640],
  scrub: [0x6b7d45],
  tarmac: [0x77797a, 0x7e7f7e],
  yard: [0x9a9b90, 0x93968a],
  cemetery: [0x7f9159],
  garden: [0x7c9156, 0x829458],
  pitch: [0x6d9a4c],
  gravel: [0x938b7c],
  soil: [0xa8946f],
  water: [0x5f8ea6],
  solar: [0x8b9a5c],
};
/** The colour of the ground by its use. Undefined where nothing is mapped. */
export function groundTones(source: LandscapeSource) {
  const use = createLandUse(source);
  const colours = new Map(Object.entries(tones).map(([k, list]) => [k, list.map((c) => new T.Color(c))]));
  return (p: Point) => {
    const found = use(p);
    const list = found && colours.get(found.kind)!;
    return list?.length ? list[found!.id % list.length] : undefined;
  };
}

// The radio tower at Ziegetsdorf, 140 m high and visible from most of the
// way: bottom, top and radius of each part as OpenStreetMap maps them.
const radioTower = [
  [0, 70, 3.7, 0xb5b2aa], [70, 71, 17.4, 0xa9a69e], [71, 79, 12.4, 0x426b80], [79, 80, 16.9, 0xa9a69e], [80, 100, 3.2, 0xb5b2aa],
  [100, 101, 4.7, 0xa9a69e], [101, 132, 1.7, 0xc4c2ba], [132, 133, 2.7, 0xa9a69e], [133, 140, 0.6, 0xc4392c],
] as const;

const unit = new T.BoxGeometry();
const round = new T.CylinderGeometry(0.5, 0.5, 1, 14);

// A lattice mast out of thin struts, one metre high in all proportions.
function lattice(height: number, foot: number, head: number, waist: number, arms: readonly (readonly [number, number])[]) {
  const positions: number[] = [],
    index: number[] = [];
  const strut = (a: T.Vector3, b: T.Vector3, thick: number) => {
    const along = b.clone().sub(a).normalize();
    const side = new T.Vector3().crossVectors(along, Math.abs(along.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)).normalize();
    const other = new T.Vector3().crossVectors(along, side);
    const first = positions.length / 3;
    for (const end of [a, b])
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) positions.push(...end.clone().addScaledVector(side, (u * thick) / 2).addScaledVector(other, (v * thick) / 2).toArray());
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      index.push(first + k, first + k + 4, first + n, first + n, first + k + 4, first + n + 4);
    }
  };
  const half = (y: number) => (y < waist ? foot + ((head - foot) * y) / waist : head) / 2;
  const corner = (k: number, y: number) => new T.Vector3((k === 0 || k === 3 ? -1 : 1) * half(y), y, (k < 2 ? -1 : 1) * half(y));
  const levels = [0];
  while (levels.at(-1)! < height - 0.5) levels.push(Math.min(height, levels.at(-1)! + Math.max(1.6, half(levels.at(-1)!) * 2.1)));
  for (let k = 0; k < 4; k++)
    for (let n = 1; n < levels.length; n++) {
      const [a, b] = [levels[n - 1]!, levels[n]!];
      strut(corner(k, a), corner(k, b), 0.2);
      strut(corner(k, a), corner((k + 1) % 4, b), 0.1);
      strut(corner((k + 1) % 4, a), corner(k, b), 0.1);
    }
  for (const [reach, up] of arms) {
    if (!reach) continue;
    const tip = new T.Vector3(reach, up * height, 0);
    for (const z of [-1, 1]) {
      const root = Math.sign(reach) * half(up * height);
      strut(new T.Vector3(root, up * height, z * half(up * height)), tip, 0.14);
      strut(new T.Vector3(root, up * height + 1.6, z * half(up * height)), tip, 0.1);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// Ballast, concrete sleepers and rails seen from above, three metres long.
function trackTexture() {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [128, 128];
  const c = canvas.getContext("2d")!;
  let seed = 11;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let i = 0; i < 128 * 128; i++) {
    const v = 105 + 55 * random();
    c.fillStyle = `rgb(${v},${v * 0.94},${v * 0.86})`;
    c.fillRect(i % 128, Math.floor(i / 128), 1, 1);
  }
  c.fillStyle = "#a5a197";
  for (let k = 0; k < 5; k++) c.fillRect(15, 6 + k * 25.6, 98, 11);
  for (const x of [35, 89]) {
    c.fillStyle = "#54402f";
    c.fillRect(x - 3, 0, 6, 128);
    c.fillStyle = "#c9ccce";
    c.fillRect(x - 1, 0, 2.4, 128);
  }
  const map = new T.CanvasTexture(canvas);
  map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

const paints = { yellow: ["#f7c70a", "#111"], blue: ["#0a4f9e", "#fff"], white: ["#f6f6f2", "#111"] } as const;
type Label = { key: string; w: number; h: number; draw: (c: CanvasRenderingContext2D) => void; x: number; y: number };

function write(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, size: number, align: "left" | "center" = "left") {
  c.font = `700 ${size}px ${face}`;
  const narrow = Math.min(1, width / c.measureText(text).width);
  c.save();
  c.translate(x, y);
  c.scale(narrow, 1);
  c.textAlign = align;
  c.textBaseline = "alphabetic";
  c.fillText(text, 0, size * 0.36);
  c.restore();
}
// Shapes of StVO signs 332, 430 and 432 to 439 in a simple form: a plate with
// a thin border, road numbers in boxes, places below, and one arrow.
function boardLabel({ panel, width, height, row, tone, arrow }: Board): Label {
  const scale = 40 / row;
  const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
  return {
    key: "",
    w,
    h,
    x: 0,
    y: 0,
    draw(c) {
      const [ground, ink] = paints[tone];
      c.fillStyle = ink === "#fff" ? "#fff" : ground;
      c.fillRect(-3, -3, w + 6, h + 6);
      c.strokeStyle = ink === "#fff" ? ground : ink;
      c.lineWidth = 3;
      c.fillStyle = ground;
      c.beginPath();
      c.roundRect(4, 4, w - 8, h - 8, 7);
      c.fill();
      c.stroke();
      const leftwards = arrow === "left" || arrow === "slightLeft";
      const room = 66;
      const x = leftwards ? room : 16;
      let y = 9;
      if (panel.refs.length) {
        let at = x;
        for (const ref of panel.refs) {
          c.font = `700 30px ${face}`;
          const wide = c.measureText(ref).width + 18;
          const own = /^A /.test(ref) ? paints.blue : /^B /.test(ref) ? paints.yellow : paints.white;
          c.fillStyle = own[1];
          c.beginPath();
          c.roundRect(at, y, wide, 38, 8);
          c.fill();
          c.fillStyle = own[0];
          c.beginPath();
          c.roundRect(at + 2.5, y + 2.5, wide - 5, 33, 6);
          c.fill();
          c.fillStyle = own[1];
          write(c, ref, at + 9, y + 19, wide, 30);
          at += wide + 9;
        }
        y += 46;
      }
      panel.to.forEach((name, i) => {
        const white = panel.local?.includes(i) && tone !== "white";
        if (white) {
          c.fillStyle = "#f6f6f2";
          c.font = `700 32px ${face}`;
          c.fillRect(x - 5, y + 1, Math.min(w - room - 16, c.measureText(name).width + 10), 37);
        }
        c.fillStyle = white ? "#111" : ink;
        write(c, name, x, y + 20, w - room - 24, 32);
        y += 40;
      });
      const turn = { up: 0, slightRight: 45, right: 90, down: 180, left: -90, slightLeft: -45 }[arrow];
      c.save();
      c.translate(leftwards ? 36 : w - 36, h / 2);
      c.rotate((turn * Math.PI) / 180);
      c.strokeStyle = ink;
      c.lineWidth = 7;
      c.lineJoin = "miter";
      c.beginPath();
      c.moveTo(0, 20);
      c.lineTo(0, -14);
      c.moveTo(-13, -3);
      c.lineTo(0, -17);
      c.lineTo(13, -3);
      c.stroke();
      c.restore();
    },
  };
}
// Signs 310 and 311.
function townLabel({ name, leaving, width, height }: TownPlate): Label {
  const [w, h] = [Math.round(width * 150), Math.round(height * 150)];
  return {
    key: name + leaving + w,
    w,
    h,
    x: 0,
    y: 0,
    draw(c) {
      c.fillStyle = "#f7c70a";
      c.fillRect(-3, -3, w + 6, h + 6);
      c.strokeStyle = "#111";
      c.lineWidth = 3;
      c.beginPath();
      c.roundRect(4, 4, w - 8, h - 8, 7);
      c.stroke();
      c.fillStyle = "#111";
      write(c, name, w / 2, h / 2, w - 26, Math.min(46, h * 0.4), "center");
      if (!leaving) return;
      c.strokeStyle = "#cc1f1a";
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(9, h - 9);
      c.lineTo(w - 9, 9);
      c.stroke();
    },
  };
}
function drawPage(labels: Label[]) {
  const wide = Math.max(1024, ...labels.map((l) => l.w + 8));
  let x = 0,
    y = 0,
    row = 0;
  for (const label of labels.sort((a, b) => b.h - a.h)) {
    if (x + label.w + 8 > wide) [x, y, row] = [0, y + row, 0];
    [label.x, label.y] = [x + 4, y + 4];
    x += label.w + 8;
    row = Math.max(row, label.h + 8);
  }
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [wide, y + row];
  const c = canvas.getContext("2d")!;
  for (const label of labels) {
    c.save();
    c.translate(label.x, label.y);
    label.draw(c);
    c.restore();
  }
  return canvas;
}

export function createLandscape(map: Regensburg, source: LandscapeSource, surroundings: SurroundingsSource): TileLayer {
  const plan = createLandscapePlan(map, source, surroundings);
  const hardware = new T.MeshLambertMaterial();
  const steel = new T.MeshLambertMaterial({ color: 0x9aa3a6, side: T.DoubleSide });
  const track = new T.MeshLambertMaterial({ map: trackTexture(), side: T.DoubleSide });
  const brook = new T.MeshLambertMaterial({ color: 0x4f6f70, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const canopy = new T.MeshLambertMaterial({ color: 0xe6e7e3, side: T.DoubleSide });
  const cable = new T.LineBasicMaterial({ color: 0x30373b, transparent: true, opacity: 0.75 });
  const pylon = lattice(heights.tower, 5.2, 1.5, heights.tower * 0.62, armsOf.tower);
  const mast = lattice(heights.lattice, 2, 1.1, heights.lattice, []);
  const matrix = new T.Matrix4(),
    turn = new T.Quaternion(),
    euler = new T.Euler(0, 0, 0, "YXZ"),
    place = new T.Vector3(),
    size = new T.Vector3(),
    colour = new T.Color();
  type Solid = { at: [number, number, number]; yaw: number; size: [number, number, number]; tone: number; pitch?: number };

  return (group, i, j) => {
    const found = plan.tile(i, j);
    if (!found) return;
    const [ox, oz] = [i * tileSize, j * tileSize];
    const boxes: Solid[] = [],
      rounds: Solid[] = [],
      pylons: Thing[] = [],
      masts: Thing[] = [];
    const box = (at: Solid["at"], yaw: number, size: Solid["size"], tone: number, pitch = 0) => void boxes.push({ at, yaw, size, tone, pitch });
    const post = (x: number, y: number, z: number, height: number, thick: number, tone: number) => box([x, y + height / 2 - 0.3, z], 0, [thick, height + 0.6, thick], tone);
    const pipe = (x: number, y: number, z: number, height: number, thick: number, tone: number) => void rounds.push({ at: [x, y + height / 2, z], yaw: 0, size: [thick, height, thick], tone });
    const beside = ({ p, yaw }: { p: Point; yaw: number }, right: number, back = 0): [number, number] => [p[0] - ox + Math.cos(yaw) * right - Math.sin(yaw) * back, p[1] - oz + Math.sin(yaw) * right + Math.cos(yaw) * back];

    const labels = new Map<string, Label>();
    const quads: { label: Label; at: [number, number, number]; yaw: number; w: number; h: number }[] = [];
    const label = (made: Label, key = made.key) => {
      if (!labels.has(key)) labels.set(key, made);
      return labels.get(key)!;
    };
    found.boards.forEach((b, k) => {
      const [x, z] = beside(b, 0),
        [fx, fz] = beside(b, 0, 0.06);
      quads.push({ label: label(boardLabel(b), "board" + k), at: [fx, b.y + b.up, fz], yaw: b.yaw, w: b.width, h: b.height });
      box([x, b.y + b.up, z], b.yaw, [b.width, b.height, 0.08], 0x8f989c);
      if (!b.posts) return;
      for (const side of [-1, 1]) {
        const [px, pz] = beside(b, side * (b.width / 2 - 0.3), -0.08);
        post(px, b.y, pz, b.up + b.height / 2, b.row > 0.6 ? 0.16 : 0.09, 0x8e979b);
        // The amber band marks a sign that nobody has mapped.
        if (b.inferred) box([px, b.y + b.up - b.height / 2 - 0.2, pz], b.yaw, [0.13, 0.13, 0.13], 0xff9d1c);
      }
    });
    for (const t of found.towns) {
      const [x, z] = beside(t, 0, 0.02);
      quads.push({ label: label(townLabel(t)), at: [x, t.y + t.up, z], yaw: t.yaw, w: t.width, h: t.height });
      if (!t.post) continue;
      const [bx, bz] = beside(t, 0, -0.03);
      box([bx, t.y + t.up, bz], t.yaw, [t.width, t.height, 0.05], 0x8f989c);
      for (const side of [-1, 1]) {
        const [px, pz] = beside(t, side * (t.width / 2 - 0.2), -0.08);
        post(px, t.y, pz, t.up + t.height / 2, 0.07, 0x8e979b);
      }
    }

    for (const { kind, a, b, ya, yb, height } of found.barriers) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const yaw = Math.atan2(b[0] - a[0], a[1] - b[1]);
      const pitch = Math.atan2(yb - ya, length);
      const [x, y, z] = [(a[0] + b[0]) / 2 - ox, (ya + yb) / 2, (a[1] + b[1]) / 2 - oz];
      if (kind === "fence") {
        post(a[0] - ox, ya, a[1] - oz, height, 0.06, 0x7d8780);
        for (const up of [0.12, height * 0.5, height - 0.05]) box([x, y + up, z], yaw, [0.03, 0.035, length], 0x8b958e, pitch);
        continue;
      }
      // Boards between posts. The planks change a little from field to field.
      const shade = (Math.round(a[0] * 3 + a[1] * 7) & 3) * 0.02;
      const tone = colour.set(kind === "timber" ? 0x9c8263 : 0xa3b3a3).multiplyScalar(0.94 + shade * 2).getHex();
      box([x, y + height / 2 - 0.2, z], yaw, [0.34, height + 0.4, length], tone, pitch);
      box([a[0] - ox, ya + height / 2 - 0.15, a[1] - oz], yaw, [0.42, height + 0.6, 0.18], kind === "timber" ? 0x7b6650 : 0x7a8286);
    }
    for (const t of found.things) {
      const [x, z] = [t.p[0] - ox, t.p[1] - oz];
      const { y, yaw, height, kind } = t;
      if (kind === "tower") pylons.push(t);
      else if (kind === "lattice") masts.push(t);
      else if (kind === "pole" || kind === "catenary") {
        post(x, y, z, height, kind === "pole" ? 0.26 : 0.22, kind === "pole" ? 0x7c6a55 : 0x7f8a86);
        if (kind === "pole") box([x, y + height * 0.95, z], yaw, [1.9, 0.12, 0.12], 0x6b7376);
      } else if (kind === "gantry" || kind === "portal") {
        const half = t.length! / 2;
        for (const side of [-1, 1]) {
          const [px, pz] = beside(t, side * half);
          post(px, y, pz, height, 0.35, 0x8b9599);
        }
        for (const up of kind === "gantry" ? [0, 0.9] : [0]) box([x, y + height - up, z], yaw, [t.length!, 0.24, 0.24], 0x8b9599);
      } else if (kind === "lamp") {
        post(x, y, z, height, 0.24, 0x8d9699);
        box([x, y + height, z], yaw, [2.2, 0.5, 0.35], 0xcfd4d2);
      } else if (kind === "antenna") {
        pipe(x, y, z, height, 0.55, 0xa7adac);
        for (const k of [0, 1, 2]) {
          const [px, pz] = beside({ p: t.p, yaw: yaw + (k * 2 * Math.PI) / 3 }, 0.6);
          box([px, y + height - 1.4, pz], yaw + (k * 2 * Math.PI) / 3 + Math.PI / 2, [0.3, 2, 0.16], 0xe4e6e3);
        }
      } else if (kind === "landmark") {
        for (const [from, to, radius, tone] of radioTower) pipe(x, y + from, z, to - from, 2 * radius, tone);
      } else if (kind === "advert") {
        pipe(x, y, z, height, 0.7, 0x9aa2a5);
        box([x, y + height, z], yaw, [4.4, 3.2, 0.7], 0xe8e6dd);
      } else if (kind === "column") {
        pipe(x, y, z, height - 0.4, 1.25, 0xd8d2c2);
        pipe(x, y + 0.7, z, height - 1.6, 1.29, 0xb98f5f);
        pipe(x, y + height - 0.4, z, 0.28, 1.6, 0x5d6b62);
      } else if (kind === "billboard") {
        box([x, y + 2.35, z], yaw, [3.8, 2.7, 0.2], 0x6b7276);
        box([x, y + 2.35, z], yaw, [3.56, 2.46, 0.24], 0xd9cfae);
        for (const side of [-1.3, 1.3]) {
          const [px, pz] = beside(t, side);
          post(px, y, pz, 1.2, 0.12, 0x6b7276);
        }
      } else if (kind === "cross") {
        post(x, y, z, height, 0.18, 0x6a5038);
        box([x, y + height * 0.72, z], yaw, [height * 0.5, 0.17, 0.17], 0x6a5038);
      } else post(x, y, z, height, 0.1, 0xe6e8e6);
    }
    for (const { p, y, length } of found.solar) {
      const [x, z] = [p[0] - ox, p[1] - oz];
      box([x, y + 1.35, z], 0, [length, 0.06, 3.1], 0x27364f, 0.42);
      for (const d of [-2.6, 2.6]) post(x + d, y, z, 1.35, 0.1, 0x9aa2a5);
    }

    const flat: { positions: number[]; index: number[] } = { positions: [], index: [] };
    for (const { ring, y, height, posts } of found.canopies) {
      const at = ring.map(([x, z]) => new T.Vector2(x - ox, z - oz));
      for (const up of [0, 0.55]) {
        const first = flat.positions.length / 3;
        for (const p of at) flat.positions.push(p.x, y + height + up, p.y);
        for (const f of T.ShapeUtils.triangulateShape(at, [])) flat.index.push(...f.map((k) => k + first));
      }
      for (let k = 0; k < at.length; k++) {
        const [p, q] = [at[k]!, at[(k + 1) % at.length]!];
        const first = flat.positions.length / 3;
        flat.positions.push(p.x, y + height, p.y, q.x, y + height, q.y, q.x, y + height + 0.55, q.y, p.x, y + height + 0.55, p.y);
        flat.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
      }
      for (const [x, z] of posts) post(x - ox, y - 0.4, z - oz, height + 0.4, 0.3, 0xc9cdcc);
    }
    if (flat.index.length) {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(flat.positions, 3));
      geometry.setIndex(flat.index);
      const m = new T.Mesh(geometry.toNonIndexed(), canopy);
      m.geometry.computeVertexNormals();
      m.castShadow = true;
      group.add(m);
    }

    for (const [kind, material] of [["rail", track], ["stream", brook]] as const) {
      const positions: number[] = [],
        uv: number[] = [];
      for (const r of found.ribbons) {
        if (r.kind !== kind) continue;
        const put = ([p, y]: [Point, number], u: number, at: number) => {
          positions.push(p[0] - ox, y, p[1] - oz);
          uv.push(u, at / 3);
        };
        const from = r.at % 3;
        put(r.left, 0, from), put(r.right, 1, from), put(r.right2, 1, from + r.length);
        put(r.right2, 1, from + r.length), put(r.left2, 0, from + r.length), put(r.left, 0, from);
      }
      if (!positions.length) continue;
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      geometry.computeVertexNormals();
      const m = new T.Mesh(geometry, material);
      m.receiveShadow = true;
      group.add(m);
    }
    if (found.spans.length) {
      const positions: number[] = [];
      for (const { a, b, sag } of found.spans)
        for (let k = 0; k < 12; k++)
          for (const t of [k / 12, (k + 1) / 12]) positions.push(a[0] + (b[0] - a[0]) * t - ox, a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), a[2] + (b[2] - a[2]) * t - oz);
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      group.add(new T.LineSegments(geometry, cable));
    }

    if (quads.length) {
      const canvas = drawPage([...labels.values()]);
      const positions: number[] = [],
        uv: number[] = [],
        index: number[] = [];
      quads.forEach(({ label: q, at: [x, y, z], yaw, w, h }, k) => {
        const [dx, dz] = [(Math.cos(yaw) * w) / 2, (Math.sin(yaw) * w) / 2];
        const [u0, u1] = [q.x / canvas.width, (q.x + q.w) / canvas.width];
        const [v0, v1] = [1 - (q.y + q.h) / canvas.height, 1 - q.y / canvas.height];
        positions.push(x - dx, y - h / 2, z - dz, x + dx, y - h / 2, z + dz, x + dx, y + h / 2, z + dz, x - dx, y + h / 2, z - dz);
        uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
        index.push(...[0, 1, 2, 2, 3, 0].map((n) => k * 4 + n));
      });
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      geometry.setIndex(index);
      const page = new T.CanvasTexture(canvas);
      page.colorSpace = T.SRGBColorSpace;
      page.anisotropy = 16;
      const material = new T.MeshBasicMaterial({ map: page });
      // The tile only disposes the geometry. The page belongs to it alone.
      geometry.addEventListener("dispose", () => {
        page.dispose();
        material.dispose();
      });
      group.add(new T.Mesh(geometry, material));
    }
    for (const [list, geometry] of [[boxes, unit], [rounds, round]] as const) {
      if (!list.length) continue;
      const mesh = new T.InstancedMesh(geometry, hardware, list.length);
      list.forEach((b, k) => {
        euler.set(b.pitch ?? 0, -b.yaw, 0);
        mesh.setMatrixAt(k, matrix.compose(place.set(...b.at), turn.setFromEuler(euler), size.set(...b.size)));
        mesh.setColorAt(k, colour.set(b.tone));
      });
      mesh.castShadow = true;
      group.add(mesh);
    }
    for (const [list, geometry, tall] of [[pylons, pylon, heights.tower], [masts, mast, heights.lattice]] as const) {
      if (!list.length) continue;
      const mesh = new T.InstancedMesh(geometry, steel, list.length);
      list.forEach((t, k) => mesh.setMatrixAt(k, matrix.compose(place.set(t.p[0] - ox, t.y - 0.3, t.p[1] - oz), turn.setFromEuler(euler.set(0, -t.yaw, 0)), size.set(1, t.height / tall, 1))));
      group.add(mesh);
    }
  };
}
