// One place for every tunable value. Used by the browser app and the Node build script.

/** Training vehicle bumper-to-bumper length in metres. */
export const CAR_LENGTH = 4.28;

/** Area of the question bank: the city of Regensburg (the TÜV exam area). */
export const AREA = { south: 48.98, west: 12.03, north: 49.06, east: 12.18 } as const;

/** Question bank, served from public/ and written by scripts/build-questions.ts. */
export const QUESTIONS_FILE_NAME = "questions.json";

// --- Mapillary ---

export const MAPILLARY_GRAPH_URL = "https://graph.mapillary.com";
/** Traffic sign vector tiles: where each detected sign stands. */
export const MAPILLARY_SIGN_TILE_URL = "https://tiles.mapillary.com/maps/vtp/mly_map_feature_traffic_sign/2";
export const MAPILLARY_SIGN_LAYER = "traffic_sign";
/** The traffic sign layer is served at zoom 14 (one tile ≈ 1.5 km wide here). */
export const MAPILLARY_TILE_ZOOM = 14;

// --- Question bank (Node script) ---

/** Photos older than this year, and signs last seen before it, are skipped. */
export const MIN_IMAGE_YEAR = 2022;
/** Questions per sign type in the bank (a group counts for each of its signs' types once). Exam zone first. */
export const QUESTIONS_PER_SIGN_TYPE = 8;
/** Photos tried per pole; the one where the signs are biggest wins. */
export const PHOTOS_TRIED_PER_POLE = 6;
/** Signs closer than this stand on the same pole. Mapillary positions are estimates, a few meters off. */
export const SAME_POLE_RADIUS_M = 3;
/** A sign faces the camera when it points this close to the opposite of the camera direction. */
export const FACING_TOLERANCE_DEG = 60;
/** Signs that never stand on a motorway: Mapillary mistakes digital gantry signs for them. */
export const NOT_ON_MOTORWAY_CODES = ["274.1", "274.2"] as const;
/** Nominatim names a German motorway "A 93". */
export const MOTORWAY_STREET_PATTERN = /^A \d+/;
/** Photos taken closer than this show the sign cut off at the edge. */
export const MIN_PHOTO_DISTANCE_M = 5;
/** Box width as a share of the photo width. Smaller signs are too hard to read. */
export const MIN_BOX_WIDTH = 0.025;
export const FETCH_CONCURRENCY = 8;

// --- Quiz (browser) ---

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
export const CHOICE_COUNT = 4;
/** The zoom view shows the area around the box, this many times the box size. */
export const ZOOM_AREA_SCALE = 3;
export const HIDDEN_QUESTIONS_STORAGE_KEY = "regensburg-sign-trainer:hidden-questions";

// --- Street names (Node script) ---

/** OpenStreetMap reverse geocoding. Its usage policy: at most 1 request per second, a real User-Agent. */
export const NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
export const NOMINATIM_USER_AGENT = "regensburg-sign-trainer/0.1 (local learning project)";
export const NOMINATIM_DELAY_MS = 1_100;
/** Zoom 17 = "major and minor streets" in Nominatim's detail scale. */
export const NOMINATIM_ZOOM = 17;

// --- Mini map (browser) ---

export const MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const MAP_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
export const MAP_ZOOM = 17;
/** The view cone: how far it reaches and how wide it opens (a typical phone camera sees ~60°). */
export const VIEW_CONE_LENGTH_M = 45;
export const VIEW_CONE_ANGLE_DEG = 60;
export const MAP_COLORS = { camera: "#0969da", sign: "#ff1f1f", outline: "white" } as const;
