import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import type { Point } from "#core/data/roads.ts";
import { edgeKinds, frontStyles, type FrontsSource, type HouseFront, type PhotoWall, type WallPhotos } from "#core/regensburg/fronts.ts";
import { outlineIndex, type Lod2Source } from "#core/regensburg/lod2.ts";
import { propKinds } from "#core/regensburg/streetProps.ts";
import { packLine, unpackLine } from "#core/regensburg/surroundings.ts";

// Joins what was read from street photos along bus 16, one file for each
// stretch of road, into public/fronts.json. Entries that name no real house or
// no real colour are left out and reported.
type Section = {
  photos?: string[];
  houses?: ({ n?: number; at: Point; wall?: string; upper?: string; base?: string; roof?: string; trim?: string; sure?: number } & Omit<HouseFront, "wall">)[];
  edges?: { line: Point[]; kind: string; h?: number; colour?: string }[];
  boards?: { at: Point; faces: number; y: number; w: number; h: number; text?: string; fg?: string; bg?: string; post?: boolean }[];
  trees?: { at: Point; kind: string }[];
  props?: { kind: string; at: Point; faces?: number; h?: number; colour?: string; w?: number; d?: number }[];
  cars?: { line: Point[]; across?: boolean }[];
  paved?: { line: Point[]; r: number }[];
  setts?: { line: Point[] }[];
  greyCycle?: { line: Point[]; r: number }[];
  gone?: Point[];
  plants?: { at: Point; h: number; r: number }[];
};
type AutoColour = { at: Point; wall: string; photos?: string[] | number };

const folder = "data/bus16/";
const read = async <A>(path: string) => JSON.parse(await readFile(path, "utf8")) as A;
const lod2 = await read<Lod2Source>("public/lod2.json");
const outlines = outlineIndex(lod2.buildings.map((b) => unpackLine(b[5])));
const problems: string[] = [];
const colour = (value: string | undefined, where: string) => {
  if (value === undefined || value === "") return;
  if (/^#?[0-9a-f]{6}$/i.test(value)) return value.replace("#", "").toLowerCase();
  problems.push(`${where}: no colour: ${value}`);
};

const files = (await readdir(folder)).filter((f) => /^\d.*\.json$/.test(f)).sort();
const photos = new Set<string>();
const houses = new Map<number, { at: Point; look: HouseFront; sure: number }>();
const out: Required<Pick<FrontsSource, "edges" | "boards" | "trees" | "props" | "cars" | "paved" | "setts" | "greyCycle" | "gone" | "plants">> = { edges: [], boards: [], trees: [], props: [], cars: [], paved: [], setts: [], greyCycle: [], gone: [], plants: [] };
const usual = { shelter: 2.4, flag: 7, maypole: 22, mast: 30, lamp: 8, column: 3.4, fountain: 1.8, parasol: 2.6, canopy: 4.8, gantry: 6.4, cupola: 20, tower: 100 };
const round = (p: Point): Point => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
for (const file of files) {
  const section = await read<Section>(folder + file);
  for (const id of section.photos ?? []) photos.add(String(id));
  for (const h of section.houses ?? []) {
    const where = `${file} house ${h.n} at ${h.at}`;
    const [found] = outlines.at(h.at);
    if (found === undefined) {
      problems.push(where + ": no outline there");
      continue;
    }
    if (h.style && !frontStyles.includes(h.style)) problems.push(`${where}: unknown style ${h.style}`);
    const sure = h.sure ?? 0.6;
    if (sure < 0.5 || (houses.get(found)?.sure ?? 0) > sure) continue;
    const look: HouseFront = {};
    for (const part of ["wall", "upper", "base", "roof", "trim"] as const) {
      const c = colour(h[part], where);
      if (c) look[part] = c;
    }
    if (h.style && frontStyles.includes(h.style)) look.style = h.style;
    if (h.storeys && h.storeys > 0) look.storeys = Math.round(h.storeys);
    if (h.balconies !== undefined) look.balconies = h.balconies;
    if (h.trade === false) look.trade = false;
    if (h.shop) look.shop = { ...(h.shop.name && { name: h.shop.name }), fg: colour(h.shop.fg, where) ?? "ffffff", bg: colour(h.shop.bg, where) ?? "444a50" };
    houses.set(found, { at: h.at, look, sure });
  }
  for (const e of section.edges ?? []) {
    const kind = edgeKinds.indexOf(e.kind as (typeof edgeKinds)[number]);
    if (kind < 0 || !(e.line?.length > 1)) problems.push(`${file}: fence of kind ${e.kind} with ${e.line?.length} points`);
    else out.edges.push([kind, Math.round(Math.min(4, Math.max(0.4, e.h ?? 1.2)) * 10), colour(e.colour, file + " fence") ?? "8a8a84", packLine(e.line)]);
  }
  for (const b of section.boards ?? []) {
    const text = (b.text ?? "").replace(/\s*[|·/]\s*/g, "\n").trim();
    out.boards.push({ at: round(b.at), faces: Math.round(b.faces), y: b.y, w: b.w, h: b.h, text, fg: colour(b.fg, file + " board") ?? "ffffff", bg: colour(b.bg, file + " board") ?? "3a4046", post: b.post ?? true });
  }
  for (const t of section.trees ?? []) {
    if (t.kind === "conifer" || t.kind === "birch" || t.kind === "poplar") out.trees.push([t.kind, Math.round(t.at[0] * 10), Math.round(t.at[1] * 10)]);
    else problems.push(`${file}: tree of kind ${t.kind}`);
  }
  for (const q of section.props ?? []) {
    const kind = propKinds.find((k) => k === q.kind);
    if (!kind) {
      problems.push(`${file}: thing of kind ${q.kind}`);
      continue;
    }
    const c = colour(q.colour, `${file} ${kind}`);
    out.props.push({ kind, at: round(q.at), faces: Math.round(q.faces ?? 0), h: q.h ?? usual[kind], ...(c && { colour: c }), ...(q.w && { w: q.w }), ...(q.d && { d: q.d }) });
  }
  for (const row of section.cars ?? [])
    if (row.line?.length > 1) out.cars.push([row.across ? 1 : 0, packLine(row.line)]);
    else problems.push(`${file}: parked cars without a line`);
  for (const { line, r } of section.paved ?? []) out.paved.push([r, packLine(line)]);
  for (const { line, r } of section.greyCycle ?? []) out.greyCycle.push([r, packLine(line)]);
  out.gone.push(...(section.gone ?? []).map(round));
  for (const { at, h, r } of section.plants ?? []) out.plants.push([...round(at), h, r]);
  for (const { line } of section.setts ?? []) out.setts.push([4, packLine(line)]);
}
const looked = houses.size;
// Colours that a program measured fill in where nobody looked.
const measured = await read<AutoColour[]>(folder + "wall-colours.json").catch(() => []);
for (const { at, wall, photos: from } of measured) {
  const [found] = outlines.at(at);
  const c = colour(wall, "wall-colours");
  if (found === undefined || !c || houses.has(found)) continue;
  houses.set(found, { at, look: { wall: c }, sure: 0.5 });
  if (Array.isArray(from)) for (const id of from) photos.add(String(id));
}
const file: FrontsSource = {
  source: "Read from street photos by Mapillary contributors, CC BY-SA 4.0",
  photos: [...photos].sort(),
  houses: [...houses.values()].map(({ at, look }) => [Math.round(at[0] * 10), Math.round(at[1] * 10), look]),
  ...out,
};
// In one step, because the trainer may be reading it.
await writeFile("public/fronts.json.new", JSON.stringify(file));
await rename("public/fronts.json.new", "public/fronts.json");
for (const p of problems) console.log("!", p);
console.log(`${looked} houses read from photos, ${houses.size - looked} more with a measured colour, ${out.edges.length} fences, ${out.boards.length} signs, ${out.trees.length} trees, ${out.props.length} things, ${out.cars.length} rows of cars, ${photos.size} photos.`);

const walls = await read<WallPhotos>("public/facades/index.json").catch(() => undefined);
if (walls) {
  const all: PhotoWall[] = Object.values(walls.walls).flat();
  console.log(`${all.length} walls with their photo on ${Object.keys(walls.walls).length} pages.`);
}
