// Normals and linear colours are signed and unsigned bytes, to be normalised.
export type Shell = { positions: Float32Array; normals: Int8Array; uvs: Float32Array; colors: Uint8Array; index: Uint32Array };
export type Colour = readonly [number, number, number];
export type Xyz = readonly [number, number, number];

// Collects one mesh. The buffers are kept from tile to tile, because growing
// new lists for every tile keeps the garbage collector busy while driving.
export function createWriter() {
  let positions = new Float32Array(60000),
    normals = new Int8Array(60000),
    colors = new Uint8Array(60000),
    uvs = new Float32Array(40000),
    index = new Uint32Array(40000);
  let vertices = 0,
    corners = 0;
  function grow<A extends Float32Array | Int8Array | Uint8Array | Uint32Array>(old: A): A {
    const bigger = new (old.constructor as new (length: number) => A)(old.length * 2);
    bigger.set(old);
    return bigger;
  }
  return {
    get vertices() {
      return vertices;
    },
    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, c: Colour) {
      const at = vertices * 3;
      if (at + 3 > positions.length) [positions, normals, colors, uvs] = [grow(positions), grow(normals), grow(colors), grow(uvs)];
      positions[at] = x;
      positions[at + 1] = y;
      positions[at + 2] = z;
      normals[at] = Math.round(nx * 127);
      normals[at + 1] = Math.round(ny * 127);
      normals[at + 2] = Math.round(nz * 127);
      colors[at] = Math.min(255, c[0] * 255 + 0.5);
      colors[at + 1] = Math.min(255, c[1] * 255 + 0.5);
      colors[at + 2] = Math.min(255, c[2] * 255 + 0.5);
      uvs[vertices * 2] = u;
      uvs[vertices * 2 + 1] = v;
      vertices++;
    },
    triangle(a: number, b: number, c: number) {
      if (corners + 3 > index.length) index = grow(index);
      index[corners++] = a;
      index[corners++] = b;
      index[corners++] = c;
    },
    finish(): Shell {
      const out = {
        positions: positions.slice(0, vertices * 3),
        normals: normals.slice(0, vertices * 3),
        colors: colors.slice(0, vertices * 3),
        uvs: uvs.slice(0, vertices * 2),
        index: index.slice(0, corners),
      };
      vertices = corners = 0;
      return out;
    },
  };
}
export type Writer = ReturnType<typeof createWriter>;

// Colours are written as in CSS and stored linear, as the renderer needs them.
export const linear = (hex: number): Colour =>
  [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 255) / 255;
    return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as unknown as Colour;
export const shade = (c: Colour, by: number): Colour => [c[0] * by, c[1] * by, c[2] * by];
