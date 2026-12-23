import * as T from "three";
import { createBuildingMesher, type Shell } from "#core/regensburg/buildingMesh.ts";
import type { Regensburg } from "#core/regensburg/city.ts";
import { createFronts, facadePath } from "#core/regensburg/fronts.ts";
import type { SurroundingsSource } from "#core/regensburg/surroundings.ts";
import { addBoards } from "./boards.ts";
import { facadeMaterial } from "./facades.ts";
import type { TileLayer } from "./tileLayer.ts";

// Up to five draw calls a tile: walls with all that is fixed to them and flat
// roofs, all sloping roofs, walls with their street photo, and two for signs.
export function createBuildings(map: Regensburg, source: SurroundingsSource): TileLayer {
  const mesher = createBuildingMesher(map, source.buildings, source.landmarks, createFronts(source.fronts, source.wallPhotos));
  const walls = facadeMaterial();
  // The eaves are seen from below.
  const roofs = new T.MeshLambertMaterial({ vertexColors: true, map: tiles(), side: T.DoubleSide });
  let changed = false;

  // Plain walls in the colour of the house until the picture is there.
  function photoWalls(shell: Shell, i: number, j: number) {
    const material = new T.MeshLambertMaterial({ vertexColors: true });
    const g = geometry(shell);
    const gone = new AbortController();
    g.addEventListener("dispose", () => {
      gone.abort();
      (material.map?.image as ImageBitmap | undefined)?.close();
      material.map?.dispose();
      material.dispose();
    });
    void (async () => {
      const response = await fetch(facadePath(i, j), { signal: gone.signal });
      if (!response.ok) return;
      const picture = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      if (gone.signal.aborted) return picture.close();
      const texture = new T.Texture(picture);
      texture.flipY = false;
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = 8;
      // Positions in the atlas are pixels, counted from the top.
      texture.repeat.set(1 / picture.width, 1 / picture.height);
      texture.needsUpdate = true;
      Object.assign(material, { map: texture, vertexColors: false, needsUpdate: true });
      changed = true;
    })().catch(() => {});
    return new T.Mesh(g, material);
  }

  const layer: TileLayer = (group, i, j) => {
    const tile = mesher.build(i, j);
    const meshes: T.Mesh[] = [];
    if (tile.walls.index.length) meshes.push(new T.Mesh(geometry(tile.walls), walls));
    if (tile.roofs.index.length) meshes.push(new T.Mesh(geometry(tile.roofs), roofs));
    if (tile.photos.index.length) meshes.push(photoWalls(tile.photos, i, j));
    for (const m of meshes) {
      m.castShadow = m.receiveShadow = true;
      group.add(m);
    }
    addBoards(group, tile.boards);
  };
  layer.news = () => {
    const was = changed;
    changed = false;
    return was;
  };
  return layer;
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
