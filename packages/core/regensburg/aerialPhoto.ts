import type { Point } from "../data/roads.ts";
import { tileSize } from "./roadMesh.ts";
import { chamfer, photoMargin } from "./groundPhoto.ts";

// Reads colours and kinds of ground out of an aerial photo. Everything works
// on plain RGBA pixels, so it runs in tests without a picture decoder.
export type AerialPicture = {
  width: number;
  height: number;
  data: ArrayLike<number>; // RGBA, first row in the north.
  corner: Point; // Local metres of the north-western corner.
  metres: number; // Width of one pixel.
};
export const tilePicture = (i: number, j: number, png: { width: number; height: number; data: ArrayLike<number> }, margin = photoMargin): AerialPicture => ({
  ...png,
  corner: [i * tileSize - margin, j * tileSize - margin],
  metres: (tileSize + 2 * margin) / png.width,
});

// Set by eye on drawn samples. Check them against the first real pictures:
// they depend on the season of the flight and on the colour grading.
export const limits = {
  green: 0.05, // Share of green beyond red and blue.
  rough: 0.14, // Spread of the brightness, as a share of its mean.
  crown: 1.7, // Smallest radius of a tree in metres. Edges of shadows are narrower.
  shadow: 45, // Mean of the three channels, 0 to 255.
};
export type Rgb = [number, number, number];
const greenness = (r: number, g: number, b: number) => (2 * g - r - b) / (r + g + b + 1);
const brightness = (r: number, g: number, b: number) => (r + g + b) / 3;

export function contains(outline: Point[], [x, z]: Point) {
  let inside = false;
  outline.forEach((a, k) => {
    const b = outline[(k + 1) % outline.length]!;
    if (a[1] > z !== b[1] > z && x < a[0] + ((z - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
  });
  return inside;
}
function toEdge(outline: Point[], [x, z]: Point) {
  return Math.min(
    ...outline.map((a, k) => {
      const b = outline[(k + 1) % outline.length]!;
      const [u, v] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * u + (z - a[1]) * v) / (u * u + v * v || 1)));
      return Math.hypot(x - a[0] - t * u, z - a[1] - t * v);
    }),
  );
}

/** Colours inside an outline, at least `inset` metres away from its edge. */
export function pixelsIn(picture: AerialPicture, outline: Point[], inset = 0): Rgb[] {
  const { width, height, data, corner, metres } = picture;
  const range = (k: 0 | 1, size: number) => {
    const values = outline.map((p) => (p[k] - corner[k]) / metres);
    return [Math.max(0, Math.floor(Math.min(...values))), Math.min(size - 1, Math.ceil(Math.max(...values)))] as const;
  };
  const [u0, u1] = range(0, width),
    [v0, v1] = range(1, height);
  const out: Rgb[] = [];
  for (let v = v0; v <= v1; v++)
    for (let u = u0; u <= u1; u++) {
      const p: Point = [corner[0] + (u + 0.5) * metres, corner[1] + (v + 0.5) * metres];
      if (!contains(outline, p) || (inset && toEdge(outline, p) < inset)) continue;
      const k = (v * width + u) * 4;
      out.push([data[k]!, data[k + 1]!, data[k + 2]!]);
    }
  return out;
}

/**
 * Colour of a roof from the pixels on it. Gables have a bright and a dark
 * side, so the brighter half counts, without skylights and solar glare at its
 * top. Branches above the roof are left out, unless the whole roof is green.
 */
export function roofColour(pixels: Rgb[]) {
  if (pixels.length < 12) return;
  const lit = pixels.filter((p) => brightness(...p) > limits.shadow);
  const bare = lit.filter((p) => greenness(...p) < limits.green);
  const usable = bare.length > pixels.length * 0.25 ? bare : lit;
  if (usable.length < 8) return;
  const sorted = [...usable].sort((a, b) => brightness(...a) - brightness(...b));
  const part = sorted.slice(Math.floor(sorted.length * 0.55), Math.ceil(sorted.length * 0.9));
  const mean = [0, 1, 2].map((c) => part.reduce((n, p) => n + p[c]!, 0) / part.length) as Rgb;
  // How far single pixels lie from the result: high on roofs of many colours.
  const spread = Math.sqrt(usable.reduce((n, p) => n + p.reduce((m, v, c) => m + (v - mean[c]!) ** 2, 0) / 3, 0) / usable.length);
  return {
    colour: mean.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""),
    share: usable.length / pixels.length,
    spread: Math.round(spread),
  };
}

export type Cover = "trees" | "lawn" | "bare";
const analysed = 0.5; // Metres per cell of the analysis.
/** Kind of ground on a half-metre grid: crowns are green and rough, lawns green and even. */
export function coverGrid(picture: AerialPicture) {
  const { width, height, data, metres } = picture;
  const n = Math.floor((Math.min(width, height) * metres) / analysed);
  const step = analysed / metres;
  // Sums over rectangles, for brightness, its square and green pixels.
  const w = width + 1;
  const sums = [0, 1, 2].map(() => new Float64Array(w * (height + 1)));
  for (let v = 0; v < height; v++)
    for (let u = 0; u < width; u++) {
      const k = (v * width + u) * 4;
      const [r, g, b] = [data[k]!, data[k + 1]!, data[k + 2]!];
      const light = brightness(r, g, b);
      [light, light * light, greenness(r, g, b) > limits.green ? 1 : 0].forEach((value, c) => {
        const s = sums[c]!;
        s[(v + 1) * w + u + 1] = value + s[v * w + u + 1]! + s[(v + 1) * w + u]! - s[v * w + u]!;
      });
    }
  const reach = 1 / metres; // One metre in each direction.
  const kinds: Cover[] = [];
  for (let v = 0; v < n; v++)
    for (let u = 0; u < n; u++) {
      const [x, y] = [(u + 0.5) * step, (v + 0.5) * step];
      const [x0, x1] = [Math.max(0, Math.floor(x - reach)), Math.min(width, Math.ceil(x + reach))];
      const [y0, y1] = [Math.max(0, Math.floor(y - reach)), Math.min(height, Math.ceil(y + reach))];
      const area = (x1 - x0) * (y1 - y0);
      const [light, square, green] = sums.map((s) => (s[y1 * w + x1]! - s[y0 * w + x1]! - s[y1 * w + x0]! + s[y0 * w + x0]!) / area) as [number, number, number];
      const rough = Math.sqrt(Math.max(0, square - light * light)) / (light + 1);
      // The edge between a roof and a lawn is rough as well, but half of it is
      // not green.
      kinds.push(green < 0.65 ? "bare" : rough > limits.rough ? "trees" : "lawn");
    }
  return { cells: n, cell: analysed, kinds };
}

/** Share of each kind of ground inside an outline. */
export function coverIn(picture: AerialPicture, outline: Point[], grid = coverGrid(picture)) {
  const count: Record<Cover, number> = { trees: 0, lawn: 0, bare: 0 };
  let total = 0;
  grid.kinds.forEach((kind, k) => {
    const p: Point = [picture.corner[0] + ((k % grid.cells) + 0.5) * grid.cell, picture.corner[1] + (Math.floor(k / grid.cells) + 0.5) * grid.cell];
    if (!contains(outline, p)) return;
    count[kind]++;
    total++;
  });
  if (!total) return;
  return { trees: count.trees / total, lawn: count.lawn / total, bare: count.bare / total };
}

/** Tree crowns as x, z and radius: the largest circles that fit into the canopy. */
export function findTrees(picture: AerialPicture, grid = coverGrid(picture)): [x: number, z: number, radius: number][] {
  const { cells: n, cell, kinds } = grid;
  // Close small gaps between branches, or one crown falls apart into many.
  const dense = (k: number) => {
    const [u, v] = [k % n, Math.floor(k / n)];
    let green = 0,
      all = 0;
    for (let a = Math.max(0, v - 2); a <= Math.min(n - 1, v + 2); a++)
      for (let b = Math.max(0, u - 2); b <= Math.min(n - 1, u + 2); b++) [green, all] = [green + (kinds[a * n + b] === "trees" ? 1 : 0), all + 1];
    return green > all / 2;
  };
  const depth = chamfer(Float32Array.from(kinds, (_, k) => (dense(k) ? Infinity : 0)), n, cell);
  // A wood is one large area. The usual size of a crown levels its middle, so
  // that it fills up with trees instead of holding a single one.
  for (let k = 0; k < depth.length; k++) depth[k] = Math.min(4.5, depth[k]!);
  const peak = (k: number) => {
    const u = k % n;
    for (const v of [-n, 0, n]) for (const s of [-1, 0, 1]) if (u + s >= 0 && u + s < n && (depth[k + v + s] ?? 0) > depth[k]! + 1e-3) return false;
    return true;
  };
  const order = [...depth.keys()].filter((k) => depth[k]! >= limits.crown && peak(k)).sort((a, b) => depth[b]! - depth[a]!);
  const taken = new Uint8Array(n * n);
  const trees: [number, number, number][] = [];
  for (const k of order) {
    if (taken[k]) continue;
    const [u, v] = [k % n, Math.floor(k / n)];
    const radius = depth[k]!;
    trees.push([picture.corner[0] + (u + 0.5) * cell, picture.corner[1] + (v + 0.5) * cell, radius]);
    const reach = Math.ceil((radius * 1.5) / cell);
    for (let a = Math.max(0, v - reach); a <= Math.min(n - 1, v + reach); a++)
      for (let b = Math.max(0, u - reach); b <= Math.min(n - 1, u + reach); b++) if (Math.hypot(a - v, b - u) <= reach) taken[a * n + b] = 1;
  }
  return trees;
}
