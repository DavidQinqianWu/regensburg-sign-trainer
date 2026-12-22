// The survey office delivers its height models as TIFF: one band of 32-bit
// floats in strips, packed with LZW. Anything else is refused.
export type Raster = { width: number; height: number; west: number; north: number; pixel: number; data: Float32Array };

const [sizes, wanted] = [{ 3: 2, 4: 4, 12: 8 } as Record<number, number>, { width: 256, height: 257, bits: 258, compression: 259, offsets: 273, samples: 277, lengths: 279, predictor: 317, format: 339, scale: 33550, tie: 33922 }];

export function readRaster(file: Buffer): Raster {
  if (file.toString("latin1", 0, 2) !== "II" || file.readUInt16LE(2) !== 42) throw Error("Not a little-endian TIFF");
  const start = file.readUInt32LE(4);
  const tags = new Map<number, number[]>();
  for (let k = 0; k < file.readUInt16LE(start); k++) {
    const at = start + 2 + k * 12;
    const [tag, type, count] = [file.readUInt16LE(at), file.readUInt16LE(at + 2), file.readUInt32LE(at + 4)];
    const size = sizes[type];
    if (!size) continue;
    const from = size * count > 4 ? file.readUInt32LE(at + 8) : at + 8;
    tags.set(tag, Array.from({ length: count }, (_, i) => (size === 2 ? file.readUInt16LE(from + i * 2) : size === 4 ? file.readUInt32LE(from + i * 4) : file.readDoubleLE(from + i * 8))));
  }
  const get = (tag: keyof typeof wanted, or?: number) => tags.get(wanted[tag]) ?? (or === undefined ? [] : [or]);
  const [width, height] = [get("width")[0]!, get("height")[0]!];
  const kind = [get("bits")[0], get("format")[0], get("samples", 1)[0], get("predictor", 1)[0]].join();
  const packed = get("compression", 1)[0];
  if (kind !== "32,3,1,1" || (packed !== 1 && packed !== 5) || !get("offsets").length) throw Error("Unknown kind of TIFF: " + kind + " / " + packed);
  const bytes = new Uint8Array(width * height * 4);
  let at = 0;
  for (const [i, from] of get("offsets").entries()) {
    const strip = file.subarray(from, from + get("lengths")[i]!);
    if (packed === 1) at += (bytes.set(strip, at), strip.length);
    else at = unpackLzw(strip, bytes, at);
  }
  if (at !== bytes.length) throw Error(`The TIFF holds ${at} of ${bytes.length} bytes`);
  const [pixel, tie] = [get("scale")[0]!, get("tie")];
  return { width, height, pixel, west: tie[3]! - tie[0]! * pixel, north: tie[4]! + tie[1]! * pixel, data: new Float32Array(bytes.buffer) };
}

// Every code stands for an earlier piece of the output plus one byte, so the
// table only needs to remember where that piece begins.
const begins = new Int32Array(4097),
  lengths = new Int32Array(4097);
function unpackLzw(from: Uint8Array, to: Uint8Array, at: number) {
  let next = 258,
    size = 9,
    last = -1,
    bits = 0,
    held = 0;
  for (let i = 0; i < from.length; ) {
    while (held < size && i < from.length) {
      bits = ((bits << 8) | from[i++]!) & 0xffffff;
      held += 8;
    }
    if (held < size) break;
    const code = (bits >> (held - size)) & ((1 << size) - 1);
    held -= size;
    if (code === 257) break;
    if (code === 256) {
      [next, size, last] = [258, 9, -1];
      continue;
    }
    const start = at;
    if (code < 256) to[at++] = code;
    else {
      if (code >= next || last < 0) throw Error("Damaged TIFF");
      for (let k = 0, p = begins[code]!; k < lengths[code]!; k++) to[at++] = to[p + k]!;
    }
    // The new entry is the last piece and the first byte of this one, which
    // follow each other in the output. That also covers a code still open.
    if (next < 4096) {
      begins[next] = start;
      lengths[next] = at - start + 1;
      next++;
    }
    if (next >= 1 << size && size < 12) size++;
    last = code;
  }
  return at;
}
