// Builds public/questions.json: real sign poles in Regensburg, each in a Mapillary photo where all its signs were found.
// Usage: node --env-file=.env scripts/build/questions.ts

import { writeFile } from "node:fs/promises";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import {
  PRIORITY_SHARE,
  PRIORITY_ZONES,
  QUESTIONS_FILE_NAME,
} from "#core/config.ts";
import { MAPILLARY_GRAPH_URL } from "#storage/mapillary.ts";
import {
  FETCH_CONCURRENCY,
  MIN_BOX_WIDTH,
  MIN_IMAGE_YEAR,
  MIN_PHOTO_DISTANCE_M,
  NOMINATIM_DELAY_MS,
  NOMINATIM_REVERSE_URL,
  NOMINATIM_USER_AGENT,
  NOMINATIM_ZOOM,
  FACING_TOLERANCE_DEG,
  MOTORWAY_STREET_PATTERN,
  NOT_ON_MOTORWAY_CODES,
  PHOTOS_TRIED_PER_POLE,
  QUESTIONS_PER_SIGN_TYPE,
  SAME_POLE_RADIUS_M,
} from "./question-settings.ts";
import { distanceM } from "#core/algorithms/roads/geo.ts";
import { allSigns, type Sign } from "../import/sign-tiles.ts";
import { connect, initialize } from "#storage/db.ts";
import { cached, requests } from "#storage/downloads.ts";
import type { Box, Question, QuestionBank } from "#core/data/questions.ts";

const sql = connect();

const UNMAPPED_REPORT_SIZE = 30;
const MIN_LAST_SEEN_MS = Date.UTC(MIN_IMAGE_YEAR, 0, 1);

function requiredToken(): string {
  const token = process.env.MAPILLARY_TOKEN;
  if (!token)
    throw new Error(
      "MAPILLARY_TOKEN is not set in .env (use the Client Token, not the Client Secret)",
    );
  return token;
}

const isInPriorityZone = (point: { lat: number; lng: number }): boolean =>
  PRIORITY_ZONES.some((zone) => distanceM(zone, point) <= zone.radiusM);

/** Mapillary's answer when an object was removed: tiles can still list it for a while. */
const GONE_ERROR_SUBCODE = 33;
let goneCount = 0;

/** A Graph API object, or null if Mapillary no longer has it. Any other error stops the run. */
async function graph<T>(path: string): Promise<T | null> {
  const content = await cached(sql, "graph/" + path, async () => {
    const token = requiredToken();
    const response = await fetch(`${MAPILLARY_GRAPH_URL}/${path}`, {
      headers: { Authorization: `OAuth ${token}` },
    });
    if (response.ok)
      return Buffer.from(
        JSON.stringify(await response.json(), (key, value) =>
          key === "paging" ? undefined : value,
        ),
      );
    const body = await response.text();
    const subcode = (JSON.parse(body) as { error?: { error_subcode?: number } })
      .error?.error_subcode;
    if (subcode === GONE_ERROR_SUBCODE) {
      return Buffer.from("null");
    }
    throw new Error(
      `Mapillary ${path.split("?")[0]} failed: HTTP ${response.status}`,
    );
  });
  const result = JSON.parse(content.toString()) as T | null;
  if (result === null) goneCount++;
  return result;
}

/** Runs `task` over `items` with at most FETCH_CONCURRENCY at once. */
async function mapConcurrent<T, R>(
  items: readonly T[],
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));
  return results;
}

// --- Step 1: every sign in the area, from the traffic sign tiles ---

function reportUnmapped(signs: readonly Sign[]): void {
  const unmapped = new Map<string, number>();
  for (const sign of signs)
    if (!sign.code)
      unmapped.set(sign.value, (unmapped.get(sign.value) ?? 0) + 1);
  const top = [...unmapped]
    .sort((a, b) => b[1] - a[1])
    .slice(0, UNMAPPED_REPORT_SIZE);
  console.log(`Sign values not in packages/core/data/signs.ts (top ${UNMAPPED_REPORT_SIZE}):`);
  for (const [value, count] of top) console.log(`  ${count}\t${value}`);
}

// --- Step 2: group signs into poles, pick a few poles per sign type, exam zone first ---

interface Pole {
  /** The sign the photos are taken from; always in the catalog. */
  main: Sign & { code: string };
  /** Every sign on the pole, the main one too, all sides. */
  signs: Sign[];
}

const hasCode = (sign: Sign): sign is Sign & { code: string } =>
  sign.code !== null;
const shuffled = <T>(items: readonly T[]): T[] =>
  [...items].sort(() => Math.random() - 0.5);

/** Each sign joins the pole of the first sign within SAME_POLE_RADIUS_M. */
function poles(signs: readonly Sign[]): Pole[] {
  const unassigned = new Set(signs);
  const result: Pole[] = [];
  for (const seed of signs) {
    if (!unassigned.has(seed)) continue;
    const members = [...unassigned].filter(
      (sign) => distanceM(seed, sign) <= SAME_POLE_RADIUS_M,
    );
    for (const member of members) unassigned.delete(member);
    const mapped = members.filter(hasCode);
    if (mapped.length > 0)
      result.push({
        main: shuffled(mapped)[0] as Pole["main"],
        signs: members,
      });
  }
  return result;
}

function candidates(allPoles: readonly Pole[]): Pole[] {
  const byCode = new Map<string, Pole[]>();
  for (const pole of allPoles)
    byCode.set(pole.main.code, [...(byCode.get(pole.main.code) ?? []), pole]);

  const zoneQuota = Math.round(QUESTIONS_PER_SIGN_TYPE * PRIORITY_SHARE);
  const inZone = (pole: Pole) => isInPriorityZone(pole.main);
  return [...byCode.values()].flatMap((group) => {
    const zone = shuffled(group.filter(inZone));
    const rest = shuffled(group.filter((pole) => !inZone(pole)));
    const picked = [...zone.slice(0, zoneQuota), ...rest];
    return [...picked, ...zone.slice(zoneQuota)].slice(
      0,
      QUESTIONS_PER_SIGN_TYPE * 2,
    ); // spares for poles without a good photo
  });
}

// --- Step 3: for each pole, the photo where all signs facing the camera are found and biggest ---

interface FeatureImages {
  images?: {
    data: { id: string; geometry: { coordinates: [number, number] } }[];
  };
}

type FacingDirections = Record<string, { aligned_direction?: number }>;

interface ImageDetections {
  captured_at: number;
  is_pano: boolean;
  /** Position and direction corrected by Mapillary's 3D reconstruction; missing when it failed. */
  computed_geometry?: { coordinates: [number, number] };
  computed_compass_angle?: number;
  detections?: { data: { value: string; geometry: string }[] };
}

/** A detection geometry is a base64 vector tile; its polygon is in image space (0–extent). */
function boxOf(base64Geometry: string): Box | null {
  const tile = new VectorTile(
    new PbfReader(Buffer.from(base64Geometry, "base64")),
  );
  const layer = Object.values(tile.layers)[0];
  if (!layer || layer.length === 0) return null;
  const points = layer.feature(0).loadGeometry().flat();
  const xs = points.map((point) => point.x / layer.extent);
  const ys = points.map((point) => point.y / layer.extent);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    left,
    top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  };
}

function unionBox(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  return { left, top, width: right - left, height: bottom - top };
}

/** Smallest angle between two compass directions, 0–180. */
const angleBetween = (a: number, b: number): number =>
  Math.abs(((a - b + 540) % 360) - 180);

/** A sign faces the camera when its face points back along the camera direction. */
const facesCamera = (signDirection: number, cameraHeading: number): boolean =>
  angleBetween(signDirection, cameraHeading + 180) <= FACING_TOLERANCE_DEG;

/** A question before its street name is looked up. */
type PhotoQuestion = Omit<Question, "street">;

const IMAGE_FIELDS =
  "captured_at,is_pano,computed_geometry,computed_compass_angle,detections.fields(value,geometry)";
let poleSideNotInCatalog = 0;

/**
 * The pole in one photo, if the photo is usable: recent, not 360°, camera pose known,
 * and every sign on the side facing the camera in the catalog and found exactly once.
 */
async function poleInPhoto(
  pole: Pole,
  directions: FacingDirections,
  imageId: string,
): Promise<Omit<PhotoQuestion, "id" | "imageId" | "lat" | "lng"> | null> {
  const image = await graph<ImageDetections>(
    `${imageId}?fields=${IMAGE_FIELDS}`,
  );
  if (!image || image.is_pano || image.captured_at < MIN_LAST_SEEN_MS)
    return null;
  if (!image.computed_geometry || image.computed_compass_angle === undefined)
    return null;
  const heading = image.computed_compass_angle;

  const directionOf = (sign: Sign) => directions[sign.id]?.aligned_direction;
  if (pole.signs.some((sign) => directionOf(sign) === undefined)) return null; // unknown side: cannot tell what the photo should show
  const facing = pole.signs.filter((sign) =>
    facesCamera(directionOf(sign) as number, heading),
  );
  if (!facing.includes(pole.main)) return null;
  if (!facing.every(hasCode)) {
    poleSideNotInCatalog += 1; // e.g. a Zusatzzeichen: we could not ask about it, and the box would miss it
    return null;
  }

  const detections = image.detections?.data ?? [];
  const found: { box: Box; code: string }[] = [];
  for (const value of new Set(facing.map((sign) => sign.value))) {
    const expected = facing.filter((sign) => sign.value === value);
    const matches = detections.filter((detection) => detection.value === value);
    if (matches.length !== expected.length) return null; // a sign missed in this photo, or one from another pole
    for (const match of matches) {
      const box = boxOf(match.geometry);
      if (!box || box.width < MIN_BOX_WIDTH) return null;
      found.push({ box, code: (expected[0] as Sign & { code: string }).code });
    }
  }

  const topToBottom = found.sort((a, b) => a.box.top - b.box.top);
  const [lng, lat] = image.computed_geometry.coordinates;
  return {
    codes: [...new Set(topToBottom.map((item) => item.code))], // the same sign twice on a pole is asked once
    box: unionBox(topToBottom.map((item) => item.box)),
    capturedAt: new Date(image.captured_at).toISOString(),
    camera: { lat, lng, heading },
  };
}

async function questionFor(pole: Pole): Promise<PhotoQuestion | null> {
  const ids = pole.signs.map((sign) => sign.id).join(",");
  const [directions, feature] = await Promise.all([
    graph<FacingDirections>(`?ids=${ids}&fields=aligned_direction`),
    graph<FeatureImages>(`${pole.main.id}?fields=images`),
  ]);
  if (!directions || !feature) return null;

  const photos = (feature.images?.data ?? [])
    .map((image) => ({
      id: image.id,
      distance: distanceM(pole.main, {
        lng: image.geometry.coordinates[0],
        lat: image.geometry.coordinates[1],
      }),
    }))
    .filter((photo) => photo.distance >= MIN_PHOTO_DISTANCE_M)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, PHOTOS_TRIED_PER_POLE);

  let best: (PhotoQuestion & { area: number }) | null = null;
  for (const photo of photos) {
    const found = await poleInPhoto(pole, directions, photo.id);
    if (!found) continue;
    const area = found.box.width * found.box.height;
    if (best && best.area >= area) continue;
    best = {
      id: pole.main.id,
      imageId: photo.id,
      lat: pole.main.lat,
      lng: pole.main.lng,
      ...found,
      area,
    };
  }
  if (!best) return null;
  const { area: _area, ...question } = best;
  return question;
}

// --- Step 4: the street name of each camera position ---

interface NominatimAddress {
  address?: Record<string, string>;
}

/** Address parts that name the way the camera stands on, most specific first. */
const WAY_KEYS = [
  "road",
  "pedestrian",
  "footway",
  "cycleway",
  "path",
  "square",
] as const;
const DISTRICT_KEYS = ["suburb", "quarter", "village", "town", "city"] as const;

const firstOf = (
  address: Record<string, string>,
  keys: readonly string[],
): string | undefined => keys.map((key) => address[key]).find(Boolean);

async function streetAt(point: { lat: number; lng: number }): Promise<string> {
  const url = `${NOMINATIM_REVERSE_URL}?format=jsonv2&zoom=${NOMINATIM_ZOOM}&lat=${point.lat}&lon=${point.lng}`;
  const data = await cached(sql, url, async () => {
    const response = await fetch(url, {
      headers: { "User-Agent": NOMINATIM_USER_AGENT },
    });
    if (!response.ok)
      throw new Error(
        `Nominatim failed for ${point.lat},${point.lng}: HTTP ${response.status}`,
      );
    return Buffer.from(
      JSON.stringify(
        ((await response.json()) as NominatimAddress).address ?? {},
      ),
    );
  });
  const address = JSON.parse(data.toString()) as Record<string, string>;
  const parts = [
    firstOf(address, WAY_KEYS),
    firstOf(address, DISTRICT_KEYS),
  ].filter(Boolean);
  if (parts.length === 0)
    throw new Error(
      `Nominatim has no street or district for ${point.lat},${point.lng}`,
    );
  return parts.join(", ");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request at a time with a pause: Nominatim's usage policy. */
async function withStreets(
  questions: readonly PhotoQuestion[],
): Promise<Question[]> {
  console.log(
    `Looking up ${questions.length} street names (about ${Math.ceil((questions.length * NOMINATIM_DELAY_MS) / 60_000)} min)…`,
  );
  const result: Question[] = [];
  for (const question of questions) {
    const before = requests.misses;
    result.push({ ...question, street: await streetAt(question.camera) });
    if (requests.misses > before) await sleep(NOMINATIM_DELAY_MS);
  }
  return result;
}

// --- Step 5: drop impossible questions, fill each sign type up to its quota ---

/** Mapillary's AI reads digital motorway gantry signs as Tempo-30-Zone signs. */
const isZoneSignOnMotorway = (question: Question): boolean =>
  MOTORWAY_STREET_PATTERN.test(question.street) &&
  question.codes.some((code) =>
    (NOT_ON_MOTORWAY_CODES as readonly string[]).includes(code),
  );

/** Takes questions in candidate order while each of their sign types still has room. */
function takePerType(questions: readonly Question[]): Question[] {
  const countByCode = new Map<string, number>();
  return questions.filter((question) => {
    const codes = [...new Set(question.codes)];
    if (
      codes.every(
        (code) => (countByCode.get(code) ?? 0) >= QUESTIONS_PER_SIGN_TYPE,
      )
    )
      return false;
    for (const code of codes)
      countByCode.set(code, (countByCode.get(code) ?? 0) + 1);
    return true;
  });
}

async function main(): Promise<void> {
  const signs = (await allSigns(sql)).filter(
    (s) => Number(s.properties.last_seen_at) >= MIN_LAST_SEEN_MS,
  );
  reportUnmapped(signs);
  const allPoles = poles(signs);
  const picked = candidates(allPoles);
  console.log(
    `${allPoles.length} poles; looking for photos of ${picked.length} candidates…`,
  );
  let done = 0;
  const found = await mapConcurrent(picked, async (pole) => {
    const question = await questionFor(pole);
    if (++done % 50 === 0) console.log(`  ${done}/${picked.length}`);
    return question;
  });
  const withPhoto = found.filter(
    (question): question is PhotoQuestion => question !== null,
  );
  if (withPhoto.length === 0) throw new Error("No pole had a usable photo");

  const named = await withStreets(withPhoto);
  const possible = named.filter((question) => !isZoneSignOnMotorway(question));
  const questions = takePerType(possible);

  const bank: QuestionBank = {
    generatedAt: new Date().toISOString(),
    questions,
  };
  const path = new URL(`../../public/${QUESTIONS_FILE_NAME}`, import.meta.url);
  await writeFile(path, `${JSON.stringify(bank, null, 2)}\n`);
  const types = new Set(questions.flatMap((question) => question.codes)).size;
  const groups = questions.filter(
    (question) => question.codes.length > 1,
  ).length;
  const inZone = questions.filter(isInPriorityZone).length;
  console.log(
    `\n${questions.length} questions (${groups} sign groups), ${types} sign types, ${inZone} in the exam zone`,
  );
  console.log(
    `${named.length - possible.length} zone signs on a motorway dropped`,
  );
  console.log(
    `${poleSideNotInCatalog} photos skipped: the pole side has a sign not in packages/core/data/signs.ts`,
  );
  console.log(
    `${goneCount} signs or photos were removed from Mapillary and skipped`,
  );
  console.log(`Wrote ${path.pathname}`);
}

try {
  await initialize(sql);
  await main();
} finally {
  console.log(requests);
  await sql.end();
}
