/** Training vehicle bumper-to-bumper length in metres. */
export const CAR_LENGTH = 4.28;

/** Area of the question bank: the city of Regensburg (the TÜV exam area). */
export const AREA = { south: 48.98, west: 12.03, north: 49.06, east: 12.18 } as const;

/** The drivable map also covers the way south to Bad Abbach. */
export const SOUTH_AREA = { south: 48.918, west: 12.003, north: 48.984, east: 12.102 } as const;
export const insideMap = (lat: number, lng: number) =>
  [AREA, SOUTH_AREA].some((a) => lat >= a.south && lat <= a.north && lng >= a.west && lng <= a.east);

/** Question bank, served from public/ and written by scripts/build/questions.ts. */
export const QUESTIONS_FILE_NAME = "questions.json";

/**
 * Places the quiz prefers. The exam starts and ends at TÜV SÜD, Donaustaufer Str. 160.
 * The real routes are not public: add zones here, e.g. streets your instructor names.
 * The 4 km radius is a guess for a ~45 min exam drive.
 */
export const PRIORITY_ZONES = [
  { name: "TÜV SÜD Prüfstelle (Donaustaufer Str. 160)", lat: 49.0287565, lng: 12.1265291, radiusM: 4_000 },
] as const;
/** Share of questions taken from the priority zones (in the bank and in the quiz). */
export const PRIORITY_SHARE = 0.8;
