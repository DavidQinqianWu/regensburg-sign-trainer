import * as T from "three";
import { createBuildingMesher, type Shell } from "#core/regensburg/buildingMesh.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { facadeMaterial } from "./facades.ts";
import type { TileLayer } from "./tileLayer.ts";

// Two draw calls a tile: walls with all that is fixed to them and flat roofs,
// and all sloping roofs.
export function createBuildings(map: Regensburg, source: SurroundingsSource): TileLayer {
  const mesher = createBuildingMesher(map, source.buildings, source.landmarks);
  const walls = facadeMaterial();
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
