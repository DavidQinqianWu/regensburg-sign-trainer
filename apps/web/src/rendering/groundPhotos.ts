import * as T from "three";
import { tileSize, type TileMesh } from "#core/regensburg/roadMesh.ts";
import { coverReach, createGroundCover, housesByTile, markDrawn, photoPath, type GroundCover, type GroundIndex } from "#core/regensburg/groundPhoto.ts";
import type { Point } from "#core/data/roads.ts";
import type { PackedBuilding } from "#core/regensburg/surroundings.ts";

// Lays aerial photos on the ground and on the banks beside the road. Roads,
// pavements and paths stay as drawn. The photo starts a little beside them,
// because its own road edge never matches the estimated one exactly.
const pars = /* glsl */ `
varying vec2 vGroundAt;
uniform sampler2D photo;
uniform sampler2D cover;
uniform vec4 frame; // Corner x and z, size in metres, cells of the cover.
uniform float shown;
float photoHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 17.17); }
float photoNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(photoHash(i), photoHash(i + vec2(1, 0)), f.x), mix(photoHash(i + vec2(0, 1)), photoHash(i + vec2(1, 1)), f.x), f.y); }
float photoLight(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }
float photoGap(vec2 at) { return texture2D(cover, at).r * ${coverReach.toFixed(1)}; }
`;
const main = /* glsl */ `
#include <alphamap_fragment>
{
  vec2 at = (vGroundAt - frame.xy) / frame.z;
  float range = length(vViewPosition);
  float gap = photoGap(at);
  float rim = texture2D(cover, at).g;
  vec3 seen = texture2D(photo, at).rgb;
  // Sixteen metres around, to tell a shadow from a dark roof or field.
  vec3 around = textureLod(photo, at, 6.0).rgb;
  float light = photoLight(seen), usual = photoLight(around);
  // The photo has its own hard shadows, which would point the wrong way.
  float shade = 1.0 - smoothstep(0.25, 0.65, light / (usual + 0.001));
  seen *= mix(1.0, clamp(0.8 * usual / max(light, 0.002), 1.0, 5.0), 0.9 * shade);
  // Only blue sky lights a shadow. Without this it looks like water.
  seen = mix(seen, around * photoLight(seen) / max(usual, 0.002), 0.85 * shade);
  float cold = smoothstep(0.0, 0.25, (seen.b - seen.r) / (light + 0.02));
  seen = mix(seen, vec3(1.06, 1.0, 0.82) * photoLight(seen), 0.8 * cold);
  // Dark grounds are mostly the shade of crowns.
  seen *= 1.0 + 0.9 * (1.0 - smoothstep(0.02, 0.13, photoLight(seen)));
  // A pixel covers 25 cm. Close to the car it needs finer grain, and grass
  // more of it than asphalt.
  float close = 1.0 - smoothstep(6.0, 55.0, range);
  float green = smoothstep(0.08, 0.26, (2.0 * seen.g - seen.r - seen.b) / (seen.r + seen.g + seen.b + 0.001));
  float even = textureLod(map, vec2(0.5), 12.0).r;
  // Lawns and verges look fresher from the road than from above.
  seen *= mix(vec3(1.0), vec3(1.32, 1.36, 0.8), green);
  float fineGrain = texture2D(map, vGroundAt * 0.43).r / even - 1.0;
  // Computed noise has no mipmaps. Fade each part before it gets finer than
  // the ground below one screen pixel, or it flickers while driving.
  float foot = length(fwidth(vGroundAt));
  vec3 grains = (1.0 - smoothstep(vec3(0.3), vec3(0.8), foot * vec3(1.9, 5.3, 13.7)));
  float tufts = dot(grains, vec3(photoNoise(vGroundAt * 1.9), photoNoise(vGroundAt * 5.3), 0.6 * photoNoise(vGroundAt * 13.7)) - vec3(0.5, 0.5, 0.3));
  float detail = 1.0 + close * (fineGrain * (0.9 + 1.4 * green) + tufts * (0.05 + 0.24 * green));
  // Right beside a drawn edge the photo still shows the real road or a roof.
  // Take the colour from further out there and keep half of the drawn bank.
  vec3 bank = diffuseColor.rgb;
  if (gap < 2.0) {
    vec2 e = vec2(1.0 / frame.w, 0.0);
    vec2 slope = vec2(photoGap(at + e.xy) - photoGap(at - e.xy), photoGap(at + e.yx) - photoGap(at - e.yx));
    vec2 away = slope / max(length(slope), 0.001);
    bank = mix(bank, textureLod(photo, at + away * (2.6 - gap) / frame.z, 2.5).rgb * detail, 0.6);
  }
  float edge = (photoNoise(vGroundAt * 1.9) - 0.5) * 0.7 * grains.x;
  float inside = smoothstep(0.35, 1.75, gap + edge);
  float strip = smoothstep(0.1, 0.9, rim + (photoNoise(vGroundAt * 0.13) - 0.5) * 0.5 * (1.0 - rim)) * shown;
  strip *= 1.0 - 0.92 * texture2D(cover, at).b;
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(bank, seen * detail, inside), strip);
}`;

type Kind = "land" | "solid";
type Photo = {
  uniforms: Record<"photo" | "cover" | "frame" | "shown", T.IUniform>;
  materials: Record<Kind, T.Material>;
  mask: T.DataTexture;
  users: Set<string>; // Tiles that draw with it, neighbours included.
  gone: AbortController;
};
const key = (i: number, j: number) => i + ":" + j;

export function createGroundPhotos(index: GroundIndex, base: Record<Kind, T.MeshLambertMaterial>, buildings: PackedBuilding[] = [], dense?: (p: Point) => number) {
  const known = new Set(index.tiles.map(([i, j]) => key(i, j)));
  const has = (i: number, j: number) => known.has(key(i, j));
  const houses = housesByTile(buildings, has, index.margin);
  // Covers outlive their photo. A tile that comes back into view would
  // otherwise miss what its neighbours have drawn across the border.
  const covers = new Map<string, GroundCover>();
  const photos = new Map<string, Photo>();
  let changed = false;

  function coverOf(i: number, j: number) {
    let cover = covers.get(key(i, j));
    if (!cover) {
      covers.set(key(i, j), (cover = createGroundCover(i, j, index.margin)));
      for (const outline of houses.get(key(i, j)) ?? []) cover.house(outline);
    }
    return cover;
  }

  function material(kind: Kind, uniforms: Photo["uniforms"]) {
    const from = base[kind];
    const m = from.clone();
    m.onBeforeCompile = (shader, renderer) => {
      from.onBeforeCompile(shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vGroundAt;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGroundAt = (modelMatrix * vec4(position, 1.0)).xz;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\n" + pars).replace("#include <alphamap_fragment>", main);
    };
    m.customProgramCacheKey = () => "ground photo " + kind;
    return m;
  }

  async function load(photo: Photo, i: number, j: number) {
    try {
      const response = await fetch(photoPath(i, j), { signal: photo.gone.signal });
      if (!response.ok) throw Error(String(response.status));
      const picture = await createImageBitmap(await response.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      if (photo.gone.signal.aborted) return picture.close();
      const texture = new T.Texture(picture);
      texture.flipY = false; // North is the first row and the smallest z.
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = 16;
      texture.needsUpdate = true;
      photo.uniforms.photo.value = texture;
      photo.uniforms.shown.value = 1;
      changed = true;
    } catch {
      if (photo.gone.signal.aborted) return;
      // Fade the photos around the gap, as at the end of the strip.
      known.delete(key(i, j));
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) covers.get(key(a, b))?.outdate();
    }
  }

  function open(i: number, j: number) {
    const cover = coverOf(i, j);
    const mask = new T.DataTexture(cover.bytes, cover.cells, cover.cells, T.RGBAFormat);
    mask.minFilter = mask.magFilter = T.LinearFilter;
    cover.outdate();
    const size = tileSize + 2 * index.margin;
    const uniforms: Photo["uniforms"] = {
      photo: { value: null },
      cover: { value: mask },
      frame: { value: new T.Vector4(i * tileSize - index.margin, j * tileSize - index.margin, size, cover.cells) },
      shown: { value: 0 },
    };
    const photo: Photo = {
      uniforms,
      mask,
      materials: { land: material("land", uniforms), solid: material("solid", uniforms) },
      users: new Set(),
      gone: new AbortController(),
    };
    photos.set(key(i, j), photo);
    void load(photo, i, j);
    return photo;
  }

  /** The material for the ground at tile i, j. `user` is the tile that draws it. */
  function materialAt(kind: Kind, user: string, i: number, j: number) {
    if (!has(i, j)) return;
    const photo = photos.get(key(i, j)) ?? open(i, j);
    photo.users.add(user);
    return photo.materials[kind];
  }
  /** Tell every photo around tile i, j what the tile draws on the ground. */
  function mark(i: number, j: number, data: TileMesh) {
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (has(a, b)) markDrawn(coverOf(a, b), i, j, data);
  }
  // A new tile changes the covers of its neighbours too. While driving, only
  // one of them is worked out per frame.
  function settle(everything: boolean) {
    for (const [k, photo] of photos) {
      const cover = covers.get(k)!;
      if (!cover.stale) continue;
      cover.settle(has, dense);
      photo.mask.needsUpdate = true;
      changed = true;
      if (!everything) return;
    }
  }
  function release(user: string) {
    for (const [k, photo] of photos) {
      if (!photo.users.delete(user) || photo.users.size) continue;
      photo.gone.abort();
      const texture = photo.uniforms.photo.value as T.Texture | null;
      (texture?.image as ImageBitmap | undefined)?.close();
      texture?.dispose();
      photo.mask.dispose();
      for (const m of Object.values(photo.materials)) m.dispose();
      photos.delete(k);
    }
  }
  return {
    mark,
    materialAt,
    settle,
    release,
    /** True once after a picture has arrived, when the view needs a new frame. */
    news() {
      const was = changed;
      changed = false;
      return was;
    },
  };
}
