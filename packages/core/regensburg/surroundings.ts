import type { Point, Tags } from "../data/roads.ts";
import type { FrontsSource, WallPhotos } from "./fronts.ts";
import type { TreesSource } from "./trees.ts";

// What stands beside the road: OpenStreetMap outlines and positions.
// Heights and colours are only partly mapped, so the rest is estimated.
export const buildingKinds = ["house", "flats", "shop", "industry", "public", "church", "shed", "cathedral", "tower", "wall"] as const;
export type BuildingKind = (typeof buildingKinds)[number];
export const landmarkKinds = ["supermarket", "fuel", "food", "shop", "church", "school", "health", "public", "hotel", "culture", "bus", "station", "sport", "bank"] as const;
export type LandmarkKind = (typeof landmarkKinds)[number];

// Kind, storeys (0 unknown), height in decimetres (0 unknown), roof, colour,
// outline, and the measured model where there is one (see lod2.ts).
export type PackedBuilding = [kind: number, levels: number, height: number, roof: number, colour: string, outline: number[], model?: PackedModel];
// Corners as steps east, south and up in decimetres, the first one from the
// map origin and the ground of the building. Walls and roofs are lists of
// corner numbers, each with its length in front. A shared ground keeps the
// parts of one building level: where to take it, and how far this part is
// above it.
export type PackedModel = [roofColour: string, corners: number[], walls: number[], roofs: number[], ground?: [x: number, z: number, lift: number]];
export type SurroundingsSource = {
  timestamp: string;
  buildings: PackedBuilding[];
  trees: Point[];
  rows: number[][];
  woods: number[][];
  walls: [kind: number, line: number[]][];
  landmarks: [kind: number, name: string, x: number, z: number][];
  measured?: TreesSource; // Replaces trees, rows and woods on its tiles.
  fronts?: FrontsSource; // Read from street photos (see fronts.ts).
  wallPhotos?: WallPhotos;
};

// Decimetres, every point relative to the one before.
export function packLine(points: Point[]) {
  let x = 0,
    z = 0;
  return points.flatMap((p) => {
    const [a, b] = [Math.round(p[0] * 10), Math.round(p[1] * 10)];
    const step = [a - x, b - z];
    [x, z] = [a, b];
    return step;
  });
}
export function unpackLine(packed: number[]) {
  let x = 0,
    z = 0;
  const out: Point[] = [];
  for (let i = 0; i < packed.length; i += 2) out.push([(x += packed[i]!) / 10, (z += packed[i + 1]!) / 10]);
  return out;
}

// One-based, so that zero stays "not a building".
export function buildingKind(tags: Tags) {
  const b = tags.building;
  if (!b || b === "no" || tags.location === "underground" || Number(tags.layer) < 0) return 0;
  const kind = (k: BuildingKind) => buildingKinds.indexOf(k) + 1;
  if (b === "cathedral") return kind("cathedral");
  if (/^(church|chapel|monastery|mosque|synagogue|temple)$/.test(b)) return kind("church");
  if (/^(tower|bell_tower|city_gate|gatehouse|silo|chimney|water_tower)$/.test(b) || tags.man_made === "tower") return kind("tower");
  if (/^(garage|garages|carport|shed|roof|hut|kiosk|greenhouse|service|cabin|container|toilets|bunker|allotment_house|transformer_tower|ruins)$/.test(b)) return kind("shed");
  if (/^(retail|supermarket|commercial|office)$/.test(b)) return kind("shop");
  if (/^(industrial|warehouse|hangar|manufacture|storage_tank|barn|farm_auxiliary|stable|cowshed|parking|sports_hall|stadium|depot)$/.test(b)) return kind("industry");
  if (/^(school|university|hospital|public|government|college|kindergarten|civic|fire_station|museum|hotel|dormitory|castle|palace|train_station)$/.test(b)) return kind("public");
  if (/^(apartments|residential|terrace)$/.test(b)) return kind("flats");
  return kind("house");
}
const roofs = ["", "flat", "gabled", "hipped", "pyramidal", "skillion"];
const colours: Record<string, string> = { white: "ffffff", yellow: "e8cf72", red: "b5523f", brown: "8a6248", grey: "a3a3a0", gray: "a3a3a0", beige: "e3d6b8", orange: "dc9a5c", green: "9db48b", blue: "8ea9c2", pink: "e3b7ad", black: "3a3a3a" };
export function buildingLook(tags: Tags): [number, number, number, string] {
  const number = (value?: string) => {
    const n = parseFloat(value ?? "");
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const levels = number(tags["building:levels"]);
  const shape = tags["roof:shape"] ?? "";
  const roof = shape === "half-hipped" || shape === "mansard" || shape === "gambrel" ? 2 : Math.max(0, roofs.indexOf(shape));
  const paint = (tags["building:colour"] ?? "").toLowerCase();
  const colour = /^#[0-9a-f]{6}$/.test(paint) ? paint.slice(1) : (colours[paint] ?? "");
  return [Math.min(40, Math.round(levels)), Math.min(1600, Math.round(number(tags.height) * 10)), roof, colour];
}
export function landmarkKind(tags: Tags) {
  if (!tags.name) return 0;
  const kind = (k: LandmarkKind) => landmarkKinds.indexOf(k) + 1;
  const { shop, amenity, tourism, office, leisure } = tags;
  if (tags.highway === "bus_stop") return kind("bus");
  if (tags.railway === "station") return kind("station");
  if (shop === "supermarket") return kind("supermarket");
  if (amenity === "fuel") return kind("fuel");
  if (/^(restaurant|fast_food|cafe|pub|bar|biergarten|ice_cream)$/.test(amenity ?? "")) return kind("food");
  if (amenity === "place_of_worship") return kind("church");
  if (/^(school|university|college|kindergarten)$/.test(amenity ?? "")) return kind("school");
  if (/^(hospital|clinic|pharmacy)$/.test(amenity ?? "")) return kind("health");
  if (/^(police|fire_station|townhall|courthouse|library|post_office)$/.test(amenity ?? "") || office) return kind("public");
  if (amenity === "bank") return kind("bank");
  if (/^(theatre|cinema|arts_centre)$/.test(amenity ?? "") || tourism === "museum") return kind("culture");
  if (tourism === "hotel") return kind("hotel");
  if (leisure) return kind("sport");
  if (shop && !/^(vacant|yes)$/.test(shop)) return kind("shop");
  return 0;
}
