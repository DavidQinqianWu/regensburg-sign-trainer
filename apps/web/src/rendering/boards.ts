import * as T from "three";
import type { PlacedBoard } from "#core/regensburg/buildingMesh.ts";
import { drawPage, pad, write, type Label } from "./nameBoards.ts";

// Large signs and shop names as they are lettered in street photos. A tile
// needs two draw calls: one for all lettering, one for posts and backs.
const unit = new T.BoxGeometry();
const hardware = new T.MeshLambertMaterial({ color: 0x7d8488 });

// Two lines where one would leave most of the board empty.
export function linesOf(text: string, w: number, h: number) {
  const words = text.split(/\s*\n\s*|\s+/);
  if (text.includes("\n")) return text.split(/\s*\n\s*/);
  const per = Math.max(4, Math.round((w / h) * 1.9 * Math.ceil(Math.sqrt((text.length * h) / (w * 1.9)))));
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last && last.length + word.length < per) lines[lines.length - 1] = last + " " + word;
    else lines.push(word);
  }
  return lines;
}

function labelOf({ text, fg, bg, w, h }: PlacedBoard): Label {
  const scale = Math.min(150, 700 / w, 420 / h);
  return {
    key: [text, fg, bg, w, h].join(),
    width: Math.round(w * scale),
    height: Math.round(h * scale),
    x: 0,
    y: 0,
    draw(c, width, height) {
      c.fillStyle = "#" + bg;
      c.fillRect(-pad, -pad, width + 2 * pad, height + 2 * pad);
      c.fillStyle = "#" + fg;
      const lines = linesOf(text, w, h);
      const step = (height * 0.92) / lines.length;
      lines.forEach((line, k) => write(c, line, width / 2, height * 0.04 + step * (k + 0.5), width * 0.92, Math.min(step * 0.86, height * 0.7), "center"));
    },
  };
}

export function addBoards(group: T.Group, boards: PlacedBoard[]) {
  if (!boards.length) return;
  const labels = new Map<string, Label>();
  for (const b of boards) {
    const made = labelOf(b);
    if (!labels.has(made.key)) labels.set(made.key, made);
  }
  const canvas = drawPage([...labels.values()]);
  const positions: number[] = [],
    uv: number[] = [],
    index: number[] = [];
  const boxes: T.Matrix4[] = [];
  const turned = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0);
  for (const b of boards) {
    const q = labels.get(labelOf(b).key)!;
    const [x, y, z] = b.at;
    const turn = (b.faces * Math.PI) / 180;
    // It looks north at 0 degrees, and its reader sees west on the right.
    const [nx, nz] = [Math.sin(turn), -Math.cos(turn)];
    const [rx, rz] = [(nz * b.w) / 2, (-nx * b.w) / 2];
    const n = positions.length / 3;
    const [u0, u1] = [q.x / canvas.width, (q.x + q.width) / canvas.width];
    const [v0, v1] = [1 - (q.y + q.height) / canvas.height, 1 - q.y / canvas.height];
    for (const [side, h, u, v] of [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]] as const) {
      positions.push(x + rx * side + nx * 0.07, y + (h * b.h) / 2, z + rz * side + nz * 0.07);
      uv.push(u, v);
    }
    index.push(n, n + 1, n + 2, n + 2, n + 3, n);
    turned.setFromAxisAngle(up, -turn);
    boxes.push(new T.Matrix4().compose(new T.Vector3(x, y, z), turned, new T.Vector3(b.w, b.h, 0.12)));
    if (b.ground === undefined) continue;
    const foot = b.ground - 0.4;
    const posts = b.w > 1.6 ? [-0.8, 0.8] : [0];
    for (const side of posts) boxes.push(new T.Matrix4().compose(new T.Vector3(x + rx * side - nx * 0.05, (foot + y) / 2, z + rz * side - nz * 0.05), turned, new T.Vector3(0.12, y - foot, 0.12)));
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const page = new T.CanvasTexture(canvas);
  page.colorSpace = T.SRGBColorSpace;
  page.anisotropy = 16;
  const material = new T.MeshLambertMaterial({ map: page, emissive: 0xffffff, emissiveMap: page, emissiveIntensity: 0.25 });
  // The tile only disposes the geometry. The page belongs to it alone.
  geometry.addEventListener("dispose", () => {
    page.dispose();
    material.dispose();
  });
  group.add(new T.Mesh(geometry, material));
  const backs = new T.InstancedMesh(unit, hardware, boxes.length);
  boxes.forEach((m, k) => backs.setMatrixAt(k, m));
  backs.castShadow = true;
  group.add(backs);
}
