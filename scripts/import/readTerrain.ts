import { deflateSync, inflateSync } from "node:zlib";
import type { Survey } from "#core/regensburg/survey.ts";

// Contents of public/terrain.json. The heights are whole units above 330 m,
// stored as deflated differences from one value to the next.
export type TerrainFile = {
  source: string;
  timestamp: string;
  columns: number;
  rows: number;
  heights: string; // Decimetres on the grid of city.json and south.json.
  still: string; // One bit per sample: level like water.
  roads: { ids: number[]; counts: number[]; heights: string }; // Centimetres.
};
export const missing = -32768;

export function packUnits(values: ArrayLike<number>, perMetre: number) {
  const steps = new Int16Array(values.length);
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    if (Number.isNaN(values[i]!)) {
      steps[i] = missing;
      continue;
    }
    const now = Math.round(values[i]! * perMetre);
    steps[i] = now - last;
    last = now;
  }
  return deflateSync(new Uint8Array(steps.buffer), { level: 9 }).toString("base64");
}
export function unpackUnits(text: string, perMetre: number) {
  const bytes = inflateSync(Buffer.from(text, "base64"));
  const steps = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const out = new Float32Array(steps.length);
  let last = 0;
  for (let i = 0; i < steps.length; i++) out[i] = steps[i] === missing ? NaN : (last += steps[i]!) / perMetre;
  return out;
}
export function packBits(flags: Uint8Array) {
  const bytes = new Uint8Array(Math.ceil(flags.length / 8));
  flags.forEach((f, i) => f && (bytes[i >> 3]! |= 1 << (i & 7)));
  return deflateSync(bytes, { level: 9 }).toString("base64");
}

export function openTerrain(file: TerrainFile): Survey {
  const bits = inflateSync(Buffer.from(file.still, "base64"));
  const heights = unpackUnits(file.roads.heights, 100);
  const roads = new Map<number, Float32Array>();
  let at = 0;
  for (const [i, id] of file.roads.ids.entries()) roads.set(id, heights.subarray(at, (at += file.roads.counts[i]!)));
  return {
    columns: file.columns,
    rows: file.rows,
    heights: unpackUnits(file.heights, 10),
    still: Uint8Array.from({ length: file.columns * file.rows }, (_, i) => (bits[i >> 3]! >> (i & 7)) & 1),
    roads,
  };
}
