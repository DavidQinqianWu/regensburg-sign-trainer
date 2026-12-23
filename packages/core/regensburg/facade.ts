import { clamp } from "../algorithms/roads/geometry.ts";
import type { Point } from "../data/roads.ts";
import type { BuildingKind } from "./surroundings.ts";

// The facade texture: rows of eight windows, each row one storey high. The
// page draws it from this table, so both sides agree where a window is.
// `window` is the left, right, lower and upper end of everything that must not
// be cut, such as shutters, as shares of one bay.
export const facadeSize = 2048;
export const baysPerRow = 8;
export const facadeRows = {
  blank: { pixels: 40, window: [0, 0, 0, 0] },
  panel: { pixels: 56, window: [0, 1, 0, 1] },
  old: { pixels: 160, window: [0.22, 0.78, 0.2, 0.88] },
  grand: { pixels: 160, window: [0.2, 0.8, 0.16, 0.95] },
  shutter: { pixels: 160, window: [0.12, 0.88, 0.24, 0.86] },
  louvre: { pixels: 160, window: [0.12, 0.88, 0.24, 0.86] },
  azure: { pixels: 160, window: [0.12, 0.88, 0.24, 0.86] },
  modern: { pixels: 160, window: [0.22, 0.78, 0.24, 0.9] },
  flats: { pixels: 160, window: [0.18, 0.82, 0.02, 0.9] },
  band: { pixels: 160, window: [0.04, 0.96, 0.22, 0.88] },
  door: { pixels: 160, window: [0.18, 0.82, 0, 0.95] },
  shopfront: { pixels: 176, window: [0.02, 0.98, 0, 0.98] },
  office: { pixels: 144, window: [0.02, 0.98, 0.2, 0.86] },
  hall: { pixels: 104, window: [0, 1, 0, 1] },
  gate: { pixels: 104, window: [0.06, 0.94, 0, 0.92] },
  church: { pixels: 144, window: [0.28, 0.72, 0.12, 0.86] },
} as const;
export type Row = keyof typeof facadeRows;
export const rowNames = Object.keys(facadeRows) as Row[];

// Lower and upper end of each row in the texture, clear of its neighbours.
export const rowEnds = {} as Record<Row, readonly [number, number]>;
export const rowTop = {} as Record<Row, number>;
let used = 0;
for (const name of rowNames) {
  rowTop[name] = used;
  used += facadeRows[name].pixels;
  rowEnds[name] = [(used - 1.5) / facadeSize, (rowTop[name] + 1.5) / facadeSize];
}
export const plain: Point = [0.03, (rowTop.blank + 20) / facadeSize];

// Eight small pictures share the row for railings, awnings and the like.
export const panels = { slats: 0, boards: 1, frosted: 2, sheet: 3, stripes: 4, skylight: 5, solar: 6, grille: 7 } as const;
export type Panel = keyof typeof panels;

// What the windows look like follows the age and use of a house. All walls of
// a house share it.
export type Style = "old" | "grand" | "shutter" | "louvre" | "azure" | "modern" | "flats" | "band" | "office" | "hall" | "church" | "shed" | "tower" | "cathedral" | "wall";
export function styleOf(kind: BuildingKind, old: boolean, size: number, storeys: number, dice: number): Style {
  if (kind === "industry") return "hall";
  if (kind === "church" || kind === "shed" || kind === "tower" || kind === "cathedral" || kind === "wall") return kind;
  if (old) return storeys > 2 && dice < 0.42 ? "grand" : "old";
  if (kind === "public") return "office";
  if (kind === "shop") return size > 450 && storeys < 3 ? "hall" : "office";
  if (kind === "flats" && storeys > 2 && size > 180) return storeys > 4 && dice < 0.45 ? "band" : "flats";
  return dice < 0.3 ? "shutter" : dice < 0.52 ? "louvre" : "modern";
}

export type Facade = { ground: Row; upper: Row; bay: number; door: boolean; shop: boolean };
const bays: Partial<Record<Style, number>> = { old: 2.3, grand: 2.5, shutter: 3, louvre: 3, azure: 3, modern: 3.2, flats: 3.3, band: 3.4, office: 3 };
export function facadeOf(style: Style, kind: BuildingKind, trade: boolean, front: boolean, length: number, size: number): Facade {
  const plainWall = { ground: "blank", upper: "blank", bay: 0, door: false, shop: false } as const;
  if (style === "cathedral") return { ...plainWall, ground: "church", upper: "church", bay: 6 };
  if (style === "church") return { ...plainWall, ground: length > 3 ? "church" : "blank", bay: size < 130 ? 3 : 4.6 };
  if (style === "tower") return { ...plainWall, upper: length > 2.5 ? "old" : "blank", bay: 4 };
  if (style === "shed") return { ...plainWall, ground: front && size > 12 ? "gate" : "blank", bay: 2.9 };
  if (length < 1.7 || style === "wall") return plainWall;
  if (style === "hall") {
    if (kind === "shop") return front ? { ground: "shopfront", upper: "office", bay: 4.4, door: false, shop: true } : { ...plainWall, ground: "hall", upper: "office", bay: 5 };
    return { ...plainWall, ground: front && length < 40 ? "gate" : "hall", upper: "hall", bay: 5.5 };
  }
  const row = style as Row;
  if (trade && front) return { ground: "shopfront", upper: row, bay: style === "old" ? 2.3 : 2.9, door: false, shop: true };
  return { ground: row, upper: row, bay: bays[style]!, door: front, shop: false };
}

// Storeys that fill a wall of the given height with windows of a natural
// size. What is left under the roof stays plain.
export function storeysFor(tall: number, first: number, other: number, known = 0) {
  if (tall < first + 1.9) return { storeys: 1, first: Math.min(tall, first), other };
  let storeys = Math.max(2, Math.round((tall - first) / other) + 1);
  if (known > 1 && Math.abs((tall - first) / (known - 1) - other) < 1) storeys = known;
  return { storeys, first, other: clamp((tall - first) / (storeys - 1), 2.4, other + 0.7) };
}
/** The storeys somebody counted, as long as they fit at all. */
export function exactStoreys(tall: number, storeys: number, first: number) {
  const least = 2.2;
  const count = clamp(Math.round(storeys), 1, Math.max(1, Math.floor(tall / least)));
  if (count === 1) return { storeys: 1, first: Math.min(tall, first), other: least };
  const other = clamp((tall - first) / (count - 1), least, 4.2);
  // A high ground floor gives way to the storeys above it.
  return { storeys: count, first: clamp(tall - other * (count - 1), least, first + 1.2), other };
}
