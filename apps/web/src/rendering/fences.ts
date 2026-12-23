import * as T from "three";
import type { WallPiece } from "#core/regensburg/greenery.ts";

// Fences and railings from street photos: thin sheets with see-through bands
// of one shared texture, coloured as in the photo.
const bands = ["wood", "metal", "mesh", "rail"] as const;
type Band = (typeof bands)[number];
const [wide, high, metres] = [512, 128, 2];
export const isFence = (p: WallPiece): p is WallPiece & { kind: Band } => (bands as readonly string[]).includes(p.kind);

function drawing() {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [wide, high * bands.length];
  const c = canvas.getContext("2d")!;
  const bar = (tone: number, x: number, y: number, w: number, h: number) => {
    c.fillStyle = `rgb(${tone},${tone},${tone})`;
    c.fillRect(x, y, w, h);
  };
  const draw: Record<Band, (y: number) => void> = {
    // Upright boards with narrow gaps.
    wood(y) {
      for (const r of [22, 92]) bar(150, 0, y + r, wide, 9);
      for (let k = 0; k < 16; k++) {
        bar(205 + ((k * 37) % 40), k * 32 + 2, y + 2, 27, high - 2);
        bar(170, k * 32 + 26, y + 2, 3, high - 2);
      }
    },
    // Upright bars between two rails.
    metal(y) {
      for (let k = 0; k < 21; k++) bar(230, k * (wide / 21) + 6, y + 4, 8, high - 14);
      for (const r of [10, 104]) bar(255, 0, y + r, wide, 8);
      bar(240, 0, y, 14, high);
    },
    // Wire that hides little.
    mesh(y) {
      c.strokeStyle = "rgb(225,225,225)";
      c.lineWidth = 3.4;
      for (let x = -high; x < wide + high; x += 16) {
        c.beginPath();
        c.moveTo(x, y + high), c.lineTo(x + high, y);
        c.moveTo(x, y), c.lineTo(x + high, y + high);
        c.stroke();
      }
      bar(250, 0, y, wide, 5);
      bar(250, 0, y, 13, high);
    },
    rail(y) {
      for (const r of [2, 54]) bar(250, 0, y + r, wide, 15);
      bar(235, 0, y, 18, high);
      bar(235, wide / 2, y, 18, high);
    },
  };
  bands.forEach((name, k) => {
    c.save();
    c.beginPath();
    c.rect(0, k * high, wide, high);
    c.clip();
    draw[name](k * high);
    c.restore();
  });
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function createFences() {
  const material = new T.MeshLambertMaterial({ vertexColors: true, map: drawing(), alphaTest: 0.38, side: T.DoubleSide });
  const usual: Record<Band, string> = { wood: "8a6a48", metal: "4a4f52", mesh: "6f7d70", rail: "a9afb2" };
  return (pieces: (WallPiece & { kind: Band })[], ox: number, oz: number) => {
    const positions = new Float32Array(pieces.length * 12),
      uvs = new Float32Array(pieces.length * 8),
      colours = new Float32Array(pieces.length * 12),
      index: number[] = [];
    const tint = new T.Color();
    // The pattern goes on from piece to piece.
    let along = 0;
    pieces.forEach(({ kind, colour, a, b, ya, yb, ha, hb, first }, k) => {
      if (first) along = 0;
      const next = along + Math.hypot(b[0] - a[0], b[1] - a[1]) / metres;
      const row = bands.indexOf(kind);
      const [v1, v0] = [1 - (row + 0.02) / bands.length, 1 - (row + 0.98) / bands.length];
      positions.set([a[0] - ox, ya - 0.05, a[1] - oz, b[0] - ox, yb - 0.05, b[1] - oz, b[0] - ox, yb + hb, b[1] - oz, a[0] - ox, ya + ha, a[1] - oz], k * 12);
      uvs.set([along, v0, next, v0, next, v1, along, v1], k * 8);
      tint.set("#" + (colour ?? usual[kind]));
      for (let n = 0; n < 4; n++) tint.toArray(colours, (k * 4 + n) * 3);
      index.push(...[0, 1, 2, 2, 3, 0].map((n) => k * 4 + n));
      along = next % 1;
    });
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(positions, 3));
    g.setAttribute("uv", new T.BufferAttribute(uvs, 2));
    g.setAttribute("color", new T.BufferAttribute(colours, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const m = new T.Mesh(g, material);
    m.castShadow = m.receiveShadow = true;
    return m;
  };
}
