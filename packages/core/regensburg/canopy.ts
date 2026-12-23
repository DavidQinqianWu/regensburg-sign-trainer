import { chamfer } from "./groundPhoto.ts";

// Finds single trees in the height of everything above the ground. Works on
// a square grid of plain numbers, so it runs in tests without any pictures.
export type Canopy = {
  cells: number; // In each direction, first row in the north.
  cell: number; // Metres.
  height: Float32Array; // Metres above the ground.
  green: Uint8Array; // 2 where the photo shows leaves, 1 where a blue or dark red tree is possible.
  house: Float32Array; // Metres to the nearest house or bridge, 0 inside.
};
export type Crown = {
  x: number; // Metres from the north-western corner of the grid.
  z: number;
  height: number;
  radius: number;
  pointed: number; // Fall from the tip to half the radius, per metre.
  bush: boolean;
};

export const lowest = 0.8; // Metres. Below are lawns, crops and noise.
export const bushTop = 3;
// Usual radius of a crown of this height, for telling two crowns apart.
export const usualRadius = (height: number) => 0.9 + 0.17 * height;

/** Sums over rectangles, for shares and means around a cell. */
function sums(values: ArrayLike<number>, n: number) {
  const s = new Float64Array((n + 1) * (n + 1));
  for (let v = 0; v < n; v++) {
    let row = 0;
    for (let u = 0; u < n; u++) {
      row += values[v * n + u]!;
      s[(v + 1) * (n + 1) + u + 1] = s[v * (n + 1) + u + 1]! + row;
    }
  }
  return (u: number, v: number, reach: number) => {
    const u0 = Math.max(0, u - reach),
      u1 = Math.min(n, u + reach + 1),
      v0 = Math.max(0, v - reach),
      v1 = Math.min(n, v + reach + 1);
    return (s[v1 * (n + 1) + u1]! - s[v0 * (n + 1) + u1]! - s[v1 * (n + 1) + u0]! + s[v0 * (n + 1) + u0]!) / ((u1 - u0) * (v1 - v0));
  };
}
function blur(values: Float32Array, n: number, reach: number) {
  const mean = sums(values, n);
  const out = new Float32Array(values.length);
  for (let v = 0, k = 0; v < n; v++) for (let u = 0; u < n; u++, k++) out[k] = mean(u, v, reach);
  return out;
}

/**
 * Where plants stand: high, green around, and wider than a pole or a wire.
 * Also the distance to vehicles, walls and other hard things.
 */
function plants({ cells: n, cell, height, green, house }: Canopy) {
  const raised = sums(height.map((h) => (h >= lowest ? 1 : 0)), n),
    leaves = sums(green.map((g, k) => (g > 1 && height[k]! >= lowest ? 1 : 0)), n),
    maybe = sums(green.map((g, k) => (g && height[k]! >= lowest ? 1 : 0)), n),
    mean = sums(height, n),
    square = sums(height.map((h) => h * h), n);
  const reach = Math.round(1 / cell);
  const near = Math.round(0.5 / cell);
  const bare = (h: number, k: number) => h > 1.5 && maybe(k % n, Math.floor(k / n), near) < 0.1 * raised(k % n, Math.floor(k / n), near);
  const hard = chamfer(height.map((h, k) => (bare(h, k) ? 0 : 1e6)), n, cell);
  const mask = new Uint8Array(n * n);
  for (let k = 0; k < mask.length; k++) {
    const h = height[k]!;
    // Eaves reach beyond the walls. Leaves beside a wall may stay.
    if (!(h >= lowest) || !house[k] || (house[k]! < 1.1 && !green[k])) continue;
    const [u, v] = [k % n, Math.floor(k / n)];
    const all = raised(u, v, reach);
    const share = leaves(u, v, reach) / all;
    if (share >= 0.45) mask[k] = 1;
    // Copper beeches and crowns in the shade of others are hardly green.
    // Beside a wall the surface model slopes down like a crown, so there only
    // leaves count.
    else if (h > 4 && house[k]! > 2) {
      const ragged = square(u, v, reach) - mean(u, v, reach) ** 2 > 0.35;
      if ((ragged && share > 0.15) || (hard[k]! > 1 && maybe(u, v, reach) / all > 0.5)) mask[k] = 1;
    }
  }
  // Erode and grow back. What is thinner than this disappears.
  const inner = chamfer(Float32Array.from(mask, (m) => (m ? 1e6 : 0)), n, cell);
  const core = chamfer(Float32Array.from(inner, (d) => (d > 0.45 ? 0 : 1e6)), n, cell);
  return { mask: mask.map((m, k) => (m && core[k]! < 0.8 ? 1 : 0)), hard };
}

export function findCrowns(canopy: Canopy) {
  const { cells: n, cell, height } = canopy;
  const { mask, hard } = plants(canopy);
  const own = Float32Array.from(height, (h, k) => (mask[k] ? Math.min(h, 45) : 0));
  const reach = Math.max(1, Math.round(0.5 / cell));
  const smooth = blur(blur(own, n, reach), n, reach);

  // From the highest cell down. A cell without a higher neighbour is a new
  // tip, all others join the crown they lean on.
  const step = 0.05;
  const order = descending(smooth, mask, step);
  // A label is the number of a crown, -1 for nothing yet, -2 for what grows
  // below a crown without being part of it.
  const labels = new Int32Array(n * n).fill(-1);
  const parent: number[] = [],
    tips: number[] = [];
  const root = (k: number) => {
    while (parent[k] !== k) k = parent[k] = parent[parent[k]!]!;
    return k;
  };
  const apart = (a: number, b: number) => Math.hypot((a % n) - (b % n), Math.floor(a / n) - Math.floor(b / n)) * cell;
  const around: number[] = [];
  for (const k of order) {
    const h = smooth[k]!;
    const [u, v] = [k % n, Math.floor(k / n)];
    around.length = 0;
    let best = -1,
      top = -1,
      cut = false;
    for (let b = Math.max(0, v - 1); b <= Math.min(n - 1, v + 1); b++)
      for (let a = Math.max(0, u - 1); a <= Math.min(n - 1, u + 1); a++) {
        const o = b * n + a;
        if (labels[o]! < 0) {
          if (labels[o] === -2) cut = true;
          continue;
        }
        const r = root(labels[o]!);
        if (!around.includes(r)) around.push(r);
        if (smooth[o]! > top) [top, best] = [smooth[o]!, r];
      }
    if (best < 0) {
      // Below the foot of a crown the ground vegetation begins.
      if (cut) labels[k] = -2;
      else {
        labels[k] = parent.length;
        tips.push(k);
        parent.push(parent.length);
      }
      continue;
    }
    // Two tips of one crown are close together, with a shallow dip between.
    if (around.length > 1) {
      around.sort((a, b) => smooth[tips[b]!]! - smooth[tips[a]!]!);
      const main = around[0]!;
      for (const other of around.slice(1)) {
        const low = smooth[tips[other]!]!;
        const usual = usualRadius(low);
        const gap = apart(tips[main]!, tips[other]!);
        if ((low - h < 0.25 + 0.05 * low && gap < usual * 1.25) || gap < usual * 0.5) {
          parent[other] = main;
          if (best === other) best = main;
        }
      }
    }
    const tip = tips[best]!;
    const peak = smooth[tip]!;
    labels[k] = peak > bushTop && (h < peak * 0.3 || apart(tip, k) > usualRadius(peak) * 2) ? -2 : best;
  }

  type Sum = { count: number; x: number; z: number };
  const found = new Map<number, Sum>();
  for (let k = 0; k < labels.length; k++) {
    if (labels[k]! < 0) continue;
    const r = (labels[k] = root(labels[k]!));
    let s = found.get(r);
    if (!s) found.set(r, (s = { count: 0, x: 0, z: 0 }));
    s.count++;
    s.x += k % n;
    s.z += Math.floor(k / n);
  }
  const light = blur(own, n, 1);
  const crowns: Crown[] = [];
  const regions = new Int32Array(n * n).fill(-1);
  const names = new Map<number, number>();
  for (const [r, s] of found) {
    const tip = tips[r]!;
    if (smooth[tip]! <= bushTop) continue;
    const radius = Math.sqrt((s.count * cell * cell) / Math.PI);
    const [tu, tv] = [tip % n, Math.floor(tip / n)];
    let top = 0;
    for (let b = Math.max(0, tv - 3); b <= Math.min(n - 1, tv + 3); b++) for (let a = Math.max(0, tu - 3); a <= Math.min(n - 1, tu + 3); a++) top = Math.max(top, light[b * n + a]!);
    // Splinters between larger crowns, and the ends of branches.
    if (radius < Math.min(1.6, 0.3 + 0.1 * top)) continue;
    let ring = 0,
      seen = 0;
    const half = Math.max(1, radius * 0.6);
    for (let q = 0; q < 16; q++) {
      const [a, b] = [Math.round(tu + (Math.cos((q * Math.PI) / 8) * half) / cell), Math.round(tv + (Math.sin((q * Math.PI) / 8) * half) / cell)];
      if (a < 0 || b < 0 || a >= n || b >= n || labels[b * n + a] !== r) continue;
      ring += smooth[b * n + a]!;
      seen++;
    }
    names.set(r, crowns.length);
    // Twigs at the rim are too thin for the mask.
    crowns.push({ x: (s.x / s.count + 0.5) * cell, z: (s.z / s.count + 0.5) * cell, height: top, radius: radius * 1.08, pointed: seen > 12 ? (smooth[tip]! - ring / seen) / half : 0, bush: false });
  }
  for (let k = 0; k < labels.length; k++) if (labels[k]! >= 0) regions[k] = names.get(labels[k]!) ?? -1;
  addBushes(canopy, mask, hard, light, regions, crowns);
  return { crowns, regions };
}

// Hedges and thickets have no tips worth looking for. They are filled with
// bushes as wide as the space allows. Beside houses and vehicles the surface
// model slopes down to the ground, which is no hedge.
function addBushes({ cells: n, cell, height, house }: Canopy, mask: Uint8Array, hard: Float32Array, light: Float32Array, regions: Int32Array, crowns: Crown[]) {
  const high = Float32Array.from(regions, (r) => (r >= 0 ? 0 : 1e6));
  chamfer(high, n, cell);
  const low = new Uint8Array(n * n);
  for (let v = 1; v < n - 1; v++)
    for (let u = 1; u < n - 1; u++) {
      const k = v * n + u;
      if (!mask[k] || regions[k]! >= 0 || height[k]! > bushTop + 1 || house[k]! < 1.9 || hard[k]! < 1.3) continue;
      // The side of a tree, not something growing beside it.
      const slope = Math.hypot(light[k + 1]! - light[k - 1]!, light[k + n]! - light[k - n]!) / (2 * cell);
      if (high[k]! < 1.3 && slope > 1.2) continue;
      low[k] = 1;
    }
  const depth = chamfer(Float32Array.from(low, (m) => (m ? 1e6 : 0)), n, cell);
  // Maize, rape and tall grass are wide and even, thickets are not.
  const mean = sums(light, n),
    square = sums(light.map((h) => h * h), n),
    wide = Math.round(1.5 / cell);
  const even = (k: number) => Math.sqrt(Math.max(0, square(k % n, Math.floor(k / n), wide) - mean(k % n, Math.floor(k / n), wide) ** 2)) < 0.3;
  const field = chamfer(Float32Array.from(depth, (d, k) => (d > 2.5 && even(k) ? 0 : 1e6)), n, cell);
  const taken = new Uint8Array(n * n);
  for (const k of descending(depth.map((d) => Math.min(d, 1.1)), low, 0.05)) {
    if (taken[k] || depth[k]! < 0.4 || field[k]! < 4) continue;
    const [u, v] = [k % n, Math.floor(k / n)];
    const radius = Math.min(1.5, depth[k]! + 0.25);
    const r = Math.ceil((radius * 1.6) / cell);
    let top = 0;
    const inner: number[] = [];
    for (let b = Math.max(0, v - r); b <= Math.min(n - 1, v + r); b++)
      for (let a = Math.max(0, u - r); a <= Math.min(n - 1, u + r); a++) {
        const o = b * n + a;
        const away = Math.hypot(a - u, b - v) * cell;
        if (away > radius * 1.6) continue;
        taken[o] = 1;
        if (away > radius || !low[o]) continue;
        top = Math.max(top, light[o]!);
        inner.push(o);
      }
    if (top < 0.95) continue;
    for (const o of inner) regions[o] = crowns.length;
    crowns.push({ x: (u + 0.5) * cell, z: (v + 0.5) * cell, height: Math.min(top, bushTop + 0.5), radius, pointed: 0, bush: true });
  }
}

/** Cells of a mask by falling value, equal ones in the order of the grid. */
function descending(values: Float32Array, mask: Uint8Array, step: number) {
  let count = 0,
    most = 0;
  for (let k = 0; k < mask.length; k++)
    if (mask[k]) {
      count++;
      if (values[k]! > most) most = values[k]!;
    }
  const starts = new Uint32Array(Math.floor(most / step) + 2);
  const slot = (k: number) => starts.length - 2 - Math.max(0, Math.floor(values[k]! / step));
  for (let k = 0; k < mask.length; k++) if (mask[k]) starts[slot(k) + 1]!++;
  for (let i = 1; i < starts.length; i++) starts[i]! += starts[i - 1]!;
  const out = new Uint32Array(count);
  for (let k = 0; k < mask.length; k++) if (mask[k]) out[starts[slot(k)]!++] = k;
  return out;
}
