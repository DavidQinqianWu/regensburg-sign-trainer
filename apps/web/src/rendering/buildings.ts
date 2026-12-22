import * as T from "three";
import { baysPerRow, createBuildingMesher, facadeRows, type Shell } from "#core/regensburg/buildingMesh.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import type { TileLayer } from "./tileLayer.ts";

// Two draw calls a tile: all walls and flat roofs, and all sloping roofs.
export function createBuildings(map: Regensburg, source: SurroundingsSource): TileLayer {
  const mesher = createBuildingMesher(map, source.buildings);
  const walls = new T.MeshLambertMaterial({ vertexColors: true, map: facades() });
  // The eaves are seen from below.
  const roofs = new T.MeshLambertMaterial({ vertexColors: true, map: tiles(), side: T.DoubleSide });
  return (group, i, j) => {
    const tile = mesher.build(i, j);
    for (const [shell, material] of [[tile.walls, walls], [tile.roofs, roofs]] as const) {
      if (!shell.index.length) continue;
      const m = new T.Mesh(geometry(shell), material);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
  };
}

function geometry({ positions, normals, uvs, colors, index }: Shell) {
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(positions, 3));
  g.setAttribute("normal", new T.BufferAttribute(normals, 3, true));
  g.setAttribute("uv", new T.BufferAttribute(uvs, 2));
  g.setAttribute("color", new T.BufferAttribute(colors, 3, true));
  g.setIndex(new T.BufferAttribute(index, 1));
  return g;
}

function texture(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width, height];
  const c = canvas.getContext("2d")!;
  draw(c);
  const t = new T.CanvasTexture(canvas);
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// One row a storey, drawn on white, because the wall colour is multiplied in.
function facades() {
  const [bay, high] = [128, 128];
  return texture(bay * baysPerRow, high * facadeRows.length, (c) => {
    c.fillStyle = "#fff";
    c.fillRect(0, 0, bay * baysPerRow, high * facadeRows.length);
    const rect = (colour: string, x: number, y: number, w: number, h: number) => {
      c.fillStyle = colour;
      c.fillRect(x, y, w, h);
    };
    function glass(x: number, y: number, w: number, h: number, dark = 0) {
      const g = c.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, dark ? "#46525c" : "#5f707d");
      g.addColorStop(1, dark ? "#2c343b" : "#38434c");
      c.fillStyle = g;
      c.fillRect(x, y, w, h);
    }
    // Frame, two sashes, a sill and a shadow under the lintel.
    function pane(x: number, y: number, w: number, h: number, k: number, bars = 0) {
      rect("#cfcabf", x - 5, y - 5, w + 10, h + 10);
      rect("#fbfbf8", x - 1, y - 1, w + 2, h + 2);
      glass(x + 3, y + 3, w - 6, h - 6, k % 2);
      if (k === 2) rect("#c9c6bd", x + 3, y + 3, w - 6, h * 0.34);
      if (k === 1) for (const side of [0, 1]) rect("rgba(245,243,236,.55)", x + 3 + side * (w - 6) * 0.78, y + 3, (w - 6) * 0.22, h - 6);
      rect("#fbfbf8", x + w / 2 - 2, y, 4, h);
      for (let n = 1; n <= bars; n++) rect("#fbfbf8", x, y + (h * n) / (bars + 1) - 1.5, w, 3);
      rect("rgba(0,0,0,.35)", x + 3, y + 3, w - 6, 4);
      rect("#a9a59b", x - 7, y + h + 4, w + 14, 5);
    }
    for (const [row, name] of facadeRows.entries())
      for (let k = 0; k < baysPerRow; k++) {
        const x = k * bay,
          y = (facadeRows.length - 1 - row) * high;
        if (name === "home") pane(x + 40, y + 34, 48, 58, k);
        if (name === "old") pane(x + 36, y + 26, 56, 76, k, 2);
        if (name === "door") {
          if (k !== 1) pane(x + 40, y + 32, 48, 58, k);
          else {
            rect("#c9c4b8", x + 36, y + 14, 56, 111);
            rect("#6d5440", x + 41, y + 34, 46, 91);
            rect("#5a4333", x + 47, y + 78, 34, 38);
            glass(x + 41, y + 19, 46, 13);
            glass(x + 50, y + 42, 28, 30, 1);
          }
          rect("rgba(0,0,0,.12)", x, y + 118, bay, 7);
        }
        if (name === "shopfront") {
          rect("#dcd8cf", x, y + 6, bay, 24);
          rect("#4a4d50", x + 5, y + 31, bay - 10, 92);
          glass(x + 9, y + 35, bay - 18, 80, 0);
          rect("rgba(255,240,205,.28)", x + 9, y + 60, bay - 18, 55);
          for (const [n, tint] of ["#8c7f6c", "#a79a86", "#6f7780"].entries()) rect(tint, x + 18 + n * 34, y + 88 - ((n + k) % 3) * 8, 22, 27 + ((n + k) % 3) * 8);
          rect("#4a4d50", x + (k === 1 ? 40 : 62), y + 31, 4, 92);
          if (k === 1) rect("#4a4d50", x + 84, y + 31, 4, 92);
        }
        if (name === "office") {
          rect("#d9d7d0", x, y + 28, bay, 68);
          for (const n of [0, 1]) {
            rect("#f4f4f1", x + 4 + n * 62, y + 32, 58, 60);
            glass(x + 8 + n * 62, y + 36, 50, 52, (n + k) % 2);
          }
        }
        if (name === "hall") {
          for (let n = 0; n < bay; n += 8) rect("rgba(40,50,60,.13)", x + n, y, 3, high);
          rect("#6a747b", x + 6, y + 14, bay - 12, 18);
          glass(x + 9, y + 16, bay - 18, 14, 1);
          for (const n of [1, 2]) rect("#9aa1a5", x + (bay * n) / 3, y + 14, 3, 18);
        }
        if (name === "gate") {
          rect("#a5a59f", x + 12, y + 18, bay - 24, 107);
          rect("#d3d5d3", x + 17, y + 23, bay - 34, 102);
          for (let n = 1; n < 6; n++) rect("rgba(60,66,70,.45)", x + 17, y + 23 + n * 17, bay - 34, 2);
        }
        if (name === "church") {
          const path = (inset: number) => {
            const [l, r, t, b] = [x + 42 + inset, x + 86 - inset, y + 46, y + 100 - inset];
            c.beginPath();
            c.moveTo(l, b);
            c.lineTo(l, t);
            c.arc((l + r) / 2, t, (r - l) / 2, Math.PI, 0);
            c.lineTo(r, b);
            c.fill();
          };
          c.fillStyle = "#c4bcab";
          path(-5);
          c.fillStyle = "#46505a";
          path(0);
          rect("#8d8b84", x + 63, y + 25, 2, 75);
          for (const n of [50, 68, 84]) rect("#8d8b84", x + 42, y + n, 44, 2);
        }
      }
  });
}

// Clay tiles, two metres a side.
function tiles() {
  const size = 256;
  return texture(size, size, (c) => {
    const image = c.createImageData(size, size);
    const [across, up] = [8, 6];
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const [u, v] = [(x / size) * across, (y / size) * up];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const hash = ((Math.imul(i * 37 + j * 101 + 5, 2654435761) >>> 16) % 100) / 100;
        // Each course is darkest under the edge of the one above.
        const value = 255 * (0.8 + 0.08 * hash + 0.12 * Math.sin((u - i) * Math.PI)) * (v - j < 0.14 ? 0.72 : 1);
        image.data.set([value, value, value, 255], (y * size + x) * 4);
      }
    c.putImageData(image, 0, 0);
  });
}
