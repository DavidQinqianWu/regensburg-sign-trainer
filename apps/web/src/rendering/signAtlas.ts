import * as T from "three";
import { supportedFace } from "#core/data/signFaces.ts";
import { signFace } from "./roadSigns.ts";

const cell = 256;

// One texture for every sign face. A street full of signs then costs two
// draw calls per tile instead of two per sign.
export async function createSignAtlas(codes: Iterable<string>) {
  const list = [...new Set(codes)].filter(supportedFace).sort();
  const columns = 12;
  const rows = Math.ceil(list.length / columns);
  const faces = new Map<string, HTMLCanvasElement>();
  await Promise.all(list.map(async (code) => faces.set(code, await signFace(code, true))));
  const sheet = () => {
    const canvas = document.createElement("canvas");
    canvas.width = columns * cell;
    canvas.height = rows * cell;
    return canvas;
  };
  const front = sheet(),
    rear = sheet();
  const [f, r] = [front.getContext("2d")!, rear.getContext("2d")!];
  list.forEach((code, i) => {
    for (const c of [f, r]) c.drawImage(faces.get(code)!, (i % columns) * cell + 3, Math.floor(i / columns) * cell + 3, cell - 6, cell - 6);
  });
  r.globalCompositeOperation = "source-in";
  r.fillStyle = "#8d98a1";
  r.fillRect(0, 0, rear.width, rear.height);
  const material = (canvas: HTMLCanvasElement, side: T.Side) => {
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 8;
    return new T.MeshBasicMaterial({ map, alphaTest: 0.5, side });
  };
  const materials = [material(front, T.FrontSide), material(rear, T.BackSide)];
  const index = new Map(list.map((code, i) => [code, i]));

  function batch() {
    const positions: number[] = [],
      uv: number[] = [];
    return {
      add(code: string, [x, y, z]: [number, number, number], yaw: number, size: number) {
        const i = index.get(code)!;
        const [u0, v1] = [(i % columns) / columns, 1 - Math.floor(i / columns) / rows];
        const [u1, v0] = [u0 + 1 / columns, v1 - 1 / rows];
        const [dx, dz] = [(Math.cos(yaw) * size) / 2, (Math.sin(yaw) * size) / 2];
        const h = size / 2;
        const corners = [
          [-1, -1, u0, v0],
          [1, -1, u1, v0],
          [1, 1, u1, v1],
          [-1, 1, u0, v1],
        ] as const;
        for (const k of [0, 1, 2, 2, 3, 0]) {
          const [a, b, u, v] = corners[k]!;
          positions.push(x + dx * a, y + h * b, z + dz * a);
          uv.push(u, v);
        }
      },
      meshes() {
        if (!positions.length) return [];
        const geometry = new T.BufferGeometry();
        geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
        geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
        return materials.map((m) => new T.Mesh(geometry, m));
      },
    };
  }
  return { faces, batch, has: (code: string) => index.has(code) };
}
export type SignAtlas = Awaited<ReturnType<typeof createSignAtlas>>;
